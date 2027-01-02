import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { Address } from "@aruvi/core/Address"
import { EmailSetup, plainEmail } from "@aruvi/core/account/Email"
import { Libraries } from "@aruvi/core/account/Libraries"
import { Usage } from "@aruvi/core/account/Usage"
import { Hosting } from "@aruvi/core/ops/Hosting"
import { parseCopySource } from "@aruvi/core/ops/UpdateWorkflow"
import type { Report } from "@aruvi/core/Terms"
import { DateTime, Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { SqlClient } from "effect/sql"
import { ACCOUNTS_BACKUPS, backedUpAt } from "./Backup.ts"
import { logBreak, openHome, type Site, startServices } from "./Home.ts"
import type { Library, Tabs } from "./index.ts"
import { AccountsRoutes, AccountsServices } from "./server/AccountsApp.ts"

export interface AccountsOptions {
  readonly storage: DurableObjectStorage
  readonly files: R2Bucket
  readonly email: EmailSetup["Service"]
  readonly source: string | undefined
  readonly libraryOf: (userId: string) => Pick<DurableObjectStub<Library>, "note" | "catchUp" | "signedOut" | "stop" | "erase">
  readonly tabsOf: (userId: string) => Pick<DurableObjectStub<Tabs>, "hangUp">
}

const librariesFrom = ({ libraryOf, tabsOf }: Pick<AccountsOptions, "libraryOf" | "tabsOf">): Libraries["Service"] => {
  const ask = (what: string, asked: () => Promise<unknown>) =>
    Effect.tryPromise(asked).pipe(Effect.catchCause((cause) => Effect.logError(what, cause)), Effect.asVoid)
  return {
    note: (userId, note) => ask("A library didn't take a security note.", () => libraryOf(userId).note(note)),
    catchUp: (userId) => ask("A library didn't catch up.", () => libraryOf(userId).catchUp()),
    hangUp: (userId) => {
      const at = Date.now()
      return Effect.all([
        ask("A library wasn't told about a sign-out.", () => libraryOf(userId).signedOut(at).catch(() => libraryOf(userId).signedOut(at))),
        ask("A person's tabs weren't hung up on.", () => tabsOf(userId).hangUp())
      ], { concurrency: "unbounded", discard: true })
    },
    erase: (userId) => Effect.promise(async () => {
      // Work that's still going could leave files behind. A stopped library never answers.
      await libraryOf(userId).stop().catch(() => {})
      await libraryOf(userId).erase()
    })
  }
}

/** Anyone can ask for a device code, and one nobody polls for again would stay. A day late, so whoever is waiting still hears it expired. */
const forgetExpired = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const before = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { days: 1 }))
  for (const table of ["deviceCode", "verification", "oauthClientAssertion"]) yield* sql`DELETE FROM ${sql(table)} WHERE expiresAt < ${before}`
})

export const startAccounts = async ({ storage, files, email, source, libraryOf, tabsOf }: AccountsOptions) => {
  const home = await openHome({ storage, files, backups: ACCOUNTS_BACKUPS, rowsLeft: () => Number.POSITIVE_INFINITY })
  const services = await startServices(AccountsServices.pipe(
    Layer.provideMerge(Layer.mergeAll(
      home.platform,
      Layer.succeed(Libraries, librariesFrom({ libraryOf, tabsOf })),
      Layer.succeed(EmailSetup, { ...email, adminEmail: plainEmail(email.adminEmail).toLowerCase(), from: plainEmail(email.from) }),
      Layer.succeed(Hosting, {
        databaseBytes: () => home.storage.sql.databaseSize,
        rowsWritten: home.meter.rowsWritten,
        source: parseCopySource(source),
        backedUpAt: () => backedUpAt(files, ACCOUNTS_BACKUPS)
      })
    ))
  ))
  const run = Effect.runPromiseWith(services)
  // Their databases were lost along with this one, and only this one knows whose reminders and feeds are waiting.
  if (home.restored) void run(Effect.flatMap(AiAdmin, (ai) => ai.catchUpAll))
  return {
    siteAt: (origin: string): Site =>
      HttpRouter.toWebHandler(
        AccountsRoutes.pipe(Layer.provideMerge(Address.layerOf(origin)), Layer.provideMerge(Layer.succeedContext(services))),
        { disableLogger: true, middleware: Effect.tapCause(logBreak) }
      ),
    finishLater: async () => {
      await home.wakeBy(home.backups.due())
      await home.meter.save()
    },
    work: async () => {
      if (home.backups.due() <= Date.now()) {
        await run(forgetExpired)
        await home.backups.make()
      }
      await home.wakeBy(home.backups.due())
      await home.meter.save()
    },
    checkIn: (userId: string, report: Report) =>
      run(Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        const usage = yield* Usage
        const known = yield* sql`SELECT 1 FROM user WHERE id = ${userId}`
        if (known.length === 0) return null
        yield* usage.report(userId, report)
        return yield* usage.terms(userId)
      }))
  }
}
