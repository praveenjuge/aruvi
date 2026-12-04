import { Authorization, CurrentUser } from "@aruvi/core/api/Authorization"
import { Forbidden, Unauthorized } from "@aruvi/core/api/Errors"
import { AppConfig } from "@aruvi/core/AppConfig"
import { Effect, Layer } from "effect"
import { HttpServerRequest } from "effect/http"
import { Auth } from "../Auth.ts"

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"])

export const AuthorizationLive = Layer.effect(
  Authorization,
  Effect.gen(function*() {
    const auth = yield* Auth
    const config = yield* AppConfig
    const origin = new URL(config.publicUrl).origin

    return Authorization.of((httpEffect) =>
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const headers = new Headers(request.headers as Record<string, string>)
        const user = yield* auth.sessionUser(headers)
        if (user === undefined) {
          return yield* new Unauthorized({ message: "Sign in to continue." })
        }
        // A cookie session can only change things from Aruvi's own pages.
        if (!safeMethods.has(request.method) && headers.get("origin") !== origin) {
          return yield* new Forbidden({ message: "This request came from another site." })
        }
        return yield* Effect.provideService(httpEffect, CurrentUser, {
          user,
          actor: { _tag: "Person", source: "web" }
        })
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
