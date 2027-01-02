import { Authorization, CLI_CLIENT_ID, CurrentUser, MayDeleteForGood, OnlyAdmin, OnlyThemselves, Themselves } from "@aruvi/api/Authorization"
import { TOKEN_CLIENT } from "@aruvi/api/domain/User"
import { Forbidden, Unauthorized } from "@aruvi/api/Errors"
import { Address } from "@aruvi/core/Address"
import { Effect, Layer } from "effect"
import { HttpServerRequest } from "effect/http"
import { Who } from "./Who.ts"

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"])

const AuthorizationLive = Layer.effect(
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
        if (who.actor._tag === "Agent" && who.actor.readOnly === true && !safeMethods.has(request.method)) {
          return yield* new Forbidden({ message: `${who.actor.clientName} can only read this library. Allow changes in Settings › Connections.` })
        }
        return yield* Effect.provideService(httpEffect, CurrentUser, { user: who.user, actor: who.actor })
      })
    )
  })
)

const OnlyThemselvesLive = Layer.succeed(OnlyThemselves, OnlyThemselves.of((httpEffect) =>
  Effect.gen(function*() {
    const { user, actor } = yield* CurrentUser
    if (actor._tag !== "Person") return yield* new Forbidden({ message: "Only you can do this, from Aruvi itself." })
    return yield* Effect.provideService(httpEffect, Themselves, user.id)
  })
))

const MayDeleteForGoodLive = Layer.succeed(MayDeleteForGood, MayDeleteForGood.of((httpEffect) =>
  Effect.gen(function*() {
    const { actor } = yield* CurrentUser
    if (actor._tag !== "Person" && !(actor._tag === "Agent" && (actor.clientId === CLI_CLIENT_ID || actor.clientId.startsWith(TOKEN_CLIENT)))) {
      return yield* new Forbidden({ message: "Agents can't delete for good. Items stay in the trash for 30 days, and only the person can empty it sooner." })
    }
    return yield* httpEffect
  })
))

const OnlyAdminLive = Layer.succeed(OnlyAdmin, OnlyAdmin.of((httpEffect) =>
  Effect.gen(function*() {
    const { user, actor } = yield* CurrentUser
    if (user.role !== "admin") return yield* new Forbidden({ message: "Only the admin can do that." })
    if (actor._tag !== "Person") return yield* new Forbidden({ message: "Only the admin can do that, from Aruvi itself." })
    return yield* Effect.provideService(httpEffect, Themselves, user.id)
  })
))

export const AccessLive = Layer.mergeAll(AuthorizationLive, OnlyThemselvesLive, MayDeleteForGoodLive, OnlyAdminLive)
