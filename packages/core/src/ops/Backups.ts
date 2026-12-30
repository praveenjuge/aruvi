import { Context } from "effect"

/** The daily copy of this database in the bucket, which the Worker makes. */
export class Backups extends Context.Service<Backups, {
  /** Makes today's copy, unless there's one. */
  readonly make: () => Promise<void>
  /** When the next one should be made: a day after the first change since the last, or never while nothing changes. */
  readonly due: () => number
}>()("aruvi/Backups") {}
