import { Clock, Context, Data, Effect, Layer, Schema } from "effect"
import { InstanceSettings } from "./InstanceSettings.ts"

export interface Mail {
  readonly to: string
  readonly from: { readonly email: string; readonly name: string }
  readonly subject: string
  readonly html: string
  readonly text: string
}

/** What the owner added in Cloudflare's dashboard, and how Cloudflare sends an email. The Worker provides it. */
export class EmailSetup extends Context.Service<EmailSetup, {
  /** Whose account is the admin's. */
  readonly adminEmail: string
  /** The address Aruvi's emails come from. */
  readonly from: string
  readonly send: (mail: Mail) => Promise<unknown>
}>()("aruvi/EmailSetup") {}

/** An address the way people paste it: with spaces or quotes around it, or a name in front. */
export const plainEmail = (value: string) => {
  const unquoted = value.trim().replace(/^(["'])(.*)\1$/, "$2")
  return (/^[^<>]*<([^<>]*)>$/.exec(unquoted)?.[1] ?? unquoted).trim()
}

/** What Better Auth takes as an email address. */
export const isEmail = Schema.is(Schema.String.check(Schema.isPattern(/^(?!\.)(?!.*\.\.)[\w'+\-.]*[\w+-]@([a-z\d][a-z\d-]*\.)+[a-z]{2,}$/i), Schema.isMaxLength(254)))

/** Cloudflare's answers that mean the owner still has something to set up, rather than that one email had bad luck. */
const NEEDS_SETUP = new Set([
  "E_SENDER_NOT_VERIFIED",
  "E_SENDER_DOMAIN_NOT_AVAILABLE",
  "E_SENDER_DOMAIN_NOT_CONFIGURED",
  "E_EMAIL_SENDING_NOT_READY",
  "E_RECIPIENT_NOT_ALLOWED",
  "E_RECIPIENT_PLAN_RESTRICTED",
  "E_ACCOUNT_SUSPENDED"
])

const HOUR = 60 * 60 * 1000
/** Nobody's inbox gets more than this from Aruvi in an hour, whoever asks. */
const EACH_HOUR = 5

const stateOf = (address: string) => address === "" ? "missing" : isEmail(address) ? "ready" : "invalid"

export class EmailNotSent extends Schema.TaggedError<EmailNotSent>()("EmailNotSent", {
  reason: Schema.Literals(["setup", "tooMany", "failed"])
}) {}

/** Cloudflare turned an email down, with the code it gave. */
class NotTaken extends Data.TaggedError("NotTaken")<{ readonly code: string }> {}

/** Aruvi's emails. Nobody gets in without one, so it also knows whether they work. */
export class Email extends Context.Service<Email, {
  /** `missing` until the owner filled in both addresses properly, `refused` once Cloudflare turned an email down, until one goes out. */
  readonly state: Effect.Effect<"ready" | "missing" | "refused">
  /** How each of the two addresses looks, without what it says. */
  readonly addresses: { readonly admin: "ready" | "missing" | "invalid"; readonly from: "ready" | "missing" | "invalid" }
  readonly send: (mail: Omit<Mail, "from">) => Effect.Effect<void, EmailNotSent>
}>()("aruvi/Email") {
  static readonly layer = Layer.effect(
    Email,
    Effect.gen(function*() {
      const setup = yield* EmailSetup
      const settings = yield* InstanceSettings
      const addresses = { admin: stateOf(setup.adminEmail), from: stateOf(setup.from) } as const
      const missing = addresses.admin !== "ready" || addresses.from !== "ready"
      const sent = new Map<string, ReadonlyArray<number>>()

      /** Remembered, since Aruvi sleeps between visits. */
      const setRefused = Effect.fnUntraced(function*(refused: boolean) {
        if ((yield* settings.get).emailRefused !== refused) yield* settings.update({ emailRefused: refused })
      })

      const send = Effect.fn("Email.send")(function*(mail: Omit<Mail, "from">) {
        if (missing) return yield* new EmailNotSent({ reason: "setup" })
        const now = yield* Clock.currentTimeMillis
        for (const [to, times] of sent) if (times.at(-1)! <= now - HOUR) sent.delete(to)
        const lately = (sent.get(mail.to) ?? []).filter((at) => at > now - HOUR)
        if (lately.length >= EACH_HOUR) return yield* new EmailNotSent({ reason: "tooMany" })
        sent.set(mail.to, [...lately, now])
        yield* Effect.tryPromise({
          try: () => setup.send({ ...mail, from: { email: setup.from, name: "Aruvi" } }),
          catch: (error) => new NotTaken({ code: String((error as { readonly code?: unknown } | null)?.code) })
        }).pipe(
          Effect.catch(({ code }) =>
            Effect.gen(function*() {
              const needsSetup = NEEDS_SETUP.has(code)
              yield* Effect.logError(`Cloudflare didn't send an email: ${code}.`)
              if (needsSetup) yield* setRefused(true)
              return yield* new EmailNotSent({ reason: needsSetup ? "setup" : "failed" })
            })
          )
        )
        yield* setRefused(false)
      })

      return Email.of({
        addresses,
        state: missing ? Effect.succeed("missing") : Effect.map(settings.get, ({ emailRefused }) => emailRefused ? "refused" : "ready"),
        send
      })
    })
  )
}
