import { Authorization, CurrentUser } from "@aruvi/api/Authorization"
import { Forbidden, Unauthorized } from "@aruvi/api/Errors"
import { Address } from "@aruvi/core/Address"
import { Effect, Layer } from "effect"
import { HttpServerRequest } from "effect/http"
import { Who } from "./Who.ts"

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"])

export const AuthorizationLive = Layer.effect(
  Authorization,
  Effect.gen(function*() {
    const address = yield* Address
    const { ask } = yield* Who
    const origin = new URL(address.publicUrl).origin

    return Authorization.of((httpEffect) =>
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const who = yield* ask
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

/** Fails unless it's the admin themselves. Their tokens and agents only reach their library. */
export const requireAdmin = Effect.gen(function*() {
  const { user, actor } = yield* CurrentUser
  if (user.role !== "admin") {
    return yield* new Forbidden({ message: "Only the admin can do that." })
  }
  if (actor._tag !== "Person") return yield* new Forbidden({ message: "Only the admin can do that, from Aruvi itself." })
  return user
})
