import { CurrentUser } from "@aruvi/api/Authorization"
import { Forbidden } from "@aruvi/api/Errors"
import { Context, Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import type { Visitor } from "../../Visit.ts"

export class Who extends Context.Service<Who, {
  readonly ask: Effect.Effect<Visitor | undefined, never, HttpServerRequest.HttpServerRequest>
}>()("aruvi/Who") {}

export const themselves = Effect.gen(function*() {
  const { user, actor } = yield* CurrentUser
  if (actor._tag !== "Person") return yield* new Forbidden({ message: "Only you can do this, from Aruvi itself." })
  return user.id
})
