import { Context, type Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import type { Visitor } from "../../Visit.ts"

export class Who extends Context.Service<Who, {
  readonly ask: Effect.Effect<Visitor | undefined, never, HttpServerRequest.HttpServerRequest>
}>()("aruvi/Who") {}
