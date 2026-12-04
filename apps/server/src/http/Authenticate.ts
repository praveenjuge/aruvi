import type { Actor, User } from "@aruvi/core/domain/User"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { Auth } from "../Auth.ts"

export interface Authenticated {
  readonly user: User
  readonly actor: Actor
}

/** Who a request acts for: the signed-in person from their session cookie. */
export const authenticate = Effect.gen(function*() {
  const auth = yield* Auth
  const request = yield* HttpServerRequest.HttpServerRequest
  const user = yield* auth.sessionUser(new Headers(request.headers as Record<string, string>))
  if (user === undefined) return undefined
  return { user, actor: { _tag: "Person", source: "web" } } satisfies Authenticated
})
