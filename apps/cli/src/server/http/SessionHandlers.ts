import { Api } from "@aruvi/api/Api"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Invites } from "@aruvi/core/account/Invites"
import { SetupPassword } from "@aruvi/core/account/SetupPassword"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Auth } from "../Auth.ts"
import { authenticate } from "./Authenticate.ts"

export const SessionHandlers = HttpApiBuilder.group(
  Api,
  "session",
  Effect.fn(function*(handlers) {
    const settings = yield* InstanceSettings
    const invites = yield* Invites
    const setup = yield* SetupPassword
    const auth = yield* Auth

    return handlers.handle("get", ({ query }) =>
      Effect.gen(function*() {
        // A browser session or an agent's token, so the CLI can say who it's signed in as.
        const who = yield* authenticate
        const firstRun = yield* settings.firstRun
        return {
          user: who?.user ?? null,
          signupOpen: firstRun ? setup.state !== "missing" : query.invite !== undefined && (yield* invites.isOpen(query.invite)),
          firstRun,
          setup: setup.state,
          resetFor: query.reset === undefined ? null : (yield* auth.resetFor(query.reset)) ?? null
        }
      }))
  })
)
