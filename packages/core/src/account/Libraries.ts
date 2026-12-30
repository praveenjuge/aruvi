import { Context, type Effect } from "effect"
import type { SecurityNote } from "./SecurityLog.ts"

/** What the accounts ask of people's libraries, each in a database of its own. The Worker provides it. */
export class Libraries extends Context.Service<Libraries, {
  /** Notes something in the person's activity log. */
  readonly note: (userId: string, note: SecurityNote) => Effect.Effect<void>
  /** Has a library look at once for work it can do now, such as after AI is switched on or its limits are lifted. */
  readonly catchUp: (userId: string) => Effect.Effect<void>
  /** Erases a library with its files and backups, for good. */
  readonly erase: (userId: string) => Effect.Effect<void>
}>()("aruvi/Libraries") {}
