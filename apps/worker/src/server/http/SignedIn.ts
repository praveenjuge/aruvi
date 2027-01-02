import { ApiTokens, TOKEN_PREFIX } from "@aruvi/core/account/ApiTokens"
import { TOKEN_CLIENT } from "@aruvi/api/domain/User"
import { Context, Effect, Layer, Result } from "effect"
import { Base64 } from "effect/encoding"
import { HttpServerRequest } from "effect/http"
import type { Visitor } from "../../Visit.ts"
import { AgentTokens } from "../AgentTokens.ts"
import { Auth } from "../Auth.ts"
import { Who } from "./Who.ts"

/**
 * Checks how a request signs in: with a session cookie, an agent's OAuth token, or a personal API token.
 * @effect-expect-leaking HttpServerRequest
 */
export class SignedIn extends Context.Service<SignedIn, Who["Service"] & {
  /**
   * E-reader apps sign in with HTTP Basic: any user name, and a personal API
   * token as the password. Everything else works for them too.
   */
  readonly askReader: Who["Service"]["ask"]
}>()("aruvi/SignedIn") {
  static readonly layer = Layer.unwrap(Effect.gen(function*() {
    const auth = yield* Auth
    const tokens = yield* AgentTokens
    const apiTokens = yield* ApiTokens

    const withApiToken = Effect.fnUntraced(function*(secret: string) {
      const owner = yield* apiTokens.verify(secret)
      if (owner === undefined) return undefined
      const user = yield* tokens.user(owner.userId)
      if (user === undefined) return undefined
      const { access, id, name } = owner.token
      return {
        user,
        actor: { _tag: "Agent", clientId: `${TOKEN_CLIENT}${id}`, clientName: name, source: "rest", readOnly: access === "read" },
        cookie: false
      } satisfies Visitor
    })

    const ask = Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      const authorization = request.headers["authorization"]
      if (authorization !== undefined && /^bearer\s/i.test(authorization)) {
        const secret = authorization.trim().slice(7).trim()
        if (secret.startsWith(TOKEN_PREFIX)) return yield* withApiToken(secret)
        const agent = yield* tokens.authenticate(authorization, "api").pipe(Effect.option)
        if (agent._tag === "None") return undefined
        return { user: agent.value.user, actor: { ...agent.value.actor, source: "rest" }, cookie: false } satisfies Visitor
      }
      const user = yield* auth.sessionUser(new Headers(request.headers as Record<string, string>))
      if (user === undefined) return undefined
      return { user: { id: user.id, email: user.email, role: user.role }, actor: { _tag: "Person", source: "web" }, cookie: true } satisfies Visitor
    })

    const askReader = Effect.gen(function*() {
      const authorization = (yield* HttpServerRequest.HttpServerRequest).headers["authorization"]
      if (authorization === undefined || !/^basic\s/i.test(authorization)) return yield* ask
      const decoded = Base64.decodeString(authorization.trim().slice(6).trim())
      if (Result.isFailure(decoded)) return undefined
      return yield* withApiToken(decoded.success.slice(decoded.success.indexOf(":") + 1).trim())
    })

    return Layer.mergeAll(Layer.succeed(SignedIn, { ask, askReader }), Layer.succeed(Who, { ask }))
  }))
}
