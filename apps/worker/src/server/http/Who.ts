import { CurrentUser } from "@aruvi/api/Authorization"
import { Forbidden } from "@aruvi/api/Errors"
import { Context, Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import type { Visitor } from "../../Visit.ts"

/**
 * Who a request acts for, or nobody. The accounts work it out from a session
 * or a token (`SignedIn.ts`); a library is told by them (`Visiting.ts`).
 */
export class Who extends Context.Service<Who, {
  readonly ask: Effect.Effect<Visitor | undefined, never, HttpServerRequest.HttpServerRequest>
}>()("aruvi/Who") {}

/** The person's own id, for what only they may do in Aruvi itself. Agents are turned away. */
export const themselves = Effect.gen(function*() {
  const { user, actor } = yield* CurrentUser
  if (actor._tag !== "Person") return yield* new Forbidden({ message: "Only you can do this, from Aruvi itself." })
  return user.id
})
