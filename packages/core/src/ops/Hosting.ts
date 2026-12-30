import { Context, DateTime, Effect } from "effect"
import type { Hosting as HostingStatus } from "@aruvi/api/domain/Hosting"
import { InstanceSettings } from "../account/InstanceSettings.ts"
import { Usage } from "../account/Usage.ts"
import type { CopySource } from "./UpdateWorkflow.ts"

/** What the Worker knows about the Cloudflare account Aruvi runs in. */
export class Hosting extends Context.Service<Hosting, {
  /** What the accounts' own database takes, and wrote today. */
  readonly databaseBytes: () => number
  readonly rowsWritten: () => number
  /** Where this copy's code is, when Cloudflare built it from GitHub. */
  readonly source: CopySource | null
  /** When the latest copy of the accounts was made. */
  readonly backedUpAt: () => Promise<number | null>
}>()("aruvi/Hosting") {}

const GB = 1_000_000_000
const DAY = 86_400_000
/**
 * What Cloudflare's free plan gives the whole account. A day's Workers AI is
 * the same on every plan: more costs money on the paid one, and waits on the
 * free one.
 */
export const FREE_PLAN = { database: 5 * GB, files: 10 * GB, writesADay: 100_000, aiADay: 10_000 }

/** What's used of the account's limits, by everyone here together. */
export const hostingStatus = Effect.gen(function*() {
  const hosting = yield* Hosting
  const { paid } = yield* (yield* InstanceSettings).get
  const total = yield* (yield* Usage).total
  const now = DateTime.toEpochMillis(yield* DateTime.now)
  return {
    paid,
    resetsAt: (Math.floor(now / DAY) + 1) * DAY,
    database: { used: hosting.databaseBytes() + total.databaseBytes, limit: paid ? null : FREE_PLAN.database },
    files: { used: total.filesBytes, limit: FREE_PLAN.files },
    writes: { used: hosting.rowsWritten() + total.rows, limit: FREE_PLAN.writesADay },
    ai: { used: Math.round(total.aiUnits), limit: FREE_PLAN.aiADay },
    backedUpAt: yield* Effect.promise(hosting.backedUpAt)
  } satisfies HostingStatus
})
