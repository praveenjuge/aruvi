import { Authorization, CurrentUser } from "@aruvi/api/Authorization"
import { Forbidden, Unauthorized } from "@aruvi/api/Errors"
import { ApiTokens } from "@aruvi/core/account/ApiTokens"
import { AppConfig } from "@aruvi/core/AppConfig"
import { Effect, Layer } from "effect"
import { HttpServerRequest } from "effect/http"
import { AgentTokens } from "../AgentTokens.ts"
import { Auth } from "../Auth.ts"
import { authenticate } from "./Authenticate.ts"

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"])

export const AuthorizationLive = Layer.effect(
  Authorization,
  Effect.gen(function*() {
    const config = yield* AppConfig
    const services = Layer.mergeAll(
      Layer.succeed(Auth, yield* Auth),
      Layer.succeed(AgentTokens, yield* AgentTokens),
      Layer.succeed(ApiTokens, yield* ApiTokens)
    )
    const origin = new URL(config.publicUrl).origin

    return Authorization.of((httpEffect) =>
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const who = yield* authenticate.pipe(Effect.provide(services))
        if (who === undefined) {
          return yield* new Unauthorized({ message: "Sign in to continue." })
        }
        // A cookie session can only change things from Aruvi's own pages.
        if (who.cookie && !safeMethods.has(request.method) && request.headers["origin"] !== origin) {
          return yield* new Forbidden({ message: "This request came from another site." })
        }
        // A read-only token or agent can look but not change anything.
        if (who.actor._tag === "Agent" && who.actor.readOnly === true && !safeMethods.has(request.method)) {
          return yield* new Forbidden({ message: `${who.actor.clientName} can only read this library. Allow changes in Settings › Sign-in & agents.` })
        }
        return yield* Effect.provideService(httpEffect, CurrentUser, { user: who.user, actor: who.actor })
      })
    )
  })
)

/** Fails unless the current user is the admin. */
export const requireAdmin = Effect.gen(function*() {
  const { user } = yield* CurrentUser
  if (user.role !== "admin") {
    return yield* new Forbidden({ message: "Only the admin can do that." })
  }
  return user
})
