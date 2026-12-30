import { Context, type Effect } from "effect"
import type { SecurityNote } from "./SecurityLog.ts"

export class Libraries extends Context.Service<Libraries, {
  readonly note: (userId: string, note: SecurityNote) => Effect.Effect<void>
  readonly catchUp: (userId: string) => Effect.Effect<void>
  readonly hangUp: (userId: string) => Effect.Effect<void>
  readonly erase: (userId: string) => Effect.Effect<void>
}>()("aruvi/Libraries") {}
