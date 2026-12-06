import type { Actor, User } from "@aruvi/api/domain/User"
import { Context, Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { AgentTokens } from "../AgentTokens.ts"
import { Auth } from "../Auth.ts"

interface Authenticated {
  readonly user: User
  readonly actor: Actor
  /** True for a browser session, which writes are checked against cross-site requests for. */
  readonly cookie: boolean
}

/**
 * Who an MCP tool call acts for. MCP tools call the REST handlers in-process,
 * and only that code sets this, so no request can claim it.
 */
export const InProcessCaller = Context.Reference<{ readonly user: User; readonly actor: Actor } | undefined>(
  "aruvi/InProcessCaller",
  { defaultValue: () => undefined }
)

/**
 * Who a request acts for: an agent with an OAuth access token, or the
 * signed-in person with their session cookie.
 */
export const authenticate = Effect.gen(function*() {
  const auth = yield* Auth
  const tokens = yield* AgentTokens
  const caller = yield* InProcessCaller
  if (caller !== undefined) return { ...caller, cookie: false } satisfies Authenticated
  const request = yield* HttpServerRequest.HttpServerRequest
  const authorization = request.headers["authorization"]
  if (authorization !== undefined && /^bearer\s/i.test(authorization)) {
    const agent = yield* tokens.authenticate(authorization).pipe(Effect.option)
    if (agent._tag === "None") return undefined
    return { user: agent.value.user, actor: { ...agent.value.actor, source: "rest" }, cookie: false } satisfies Authenticated
  }
  const user = yield* auth.sessionUser(new Headers(request.headers as Record<string, string>))
  if (user === undefined) return undefined
  return { user, actor: { _tag: "Person", source: "web" }, cookie: true } satisfies Authenticated
})
