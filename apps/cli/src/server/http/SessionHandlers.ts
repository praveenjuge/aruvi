import { Api } from "@aruvi/api/Api"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Invites } from "@aruvi/core/account/Invites"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { authenticate } from "./Authenticate.ts"

export const SessionHandlers = HttpApiBuilder.group(
  Api,
  "session",
  Effect.fn(function*(handlers) {
    const settings = yield* InstanceSettings
    const invites = yield* Invites

    return handlers.handle("get", ({ query }) =>
      Effect.gen(function*() {
        // A browser session or an agent's token, so the CLI can say who it's signed in as.
        const who = yield* authenticate
        return {
          user: who?.user ?? null,
          signupOpen: (query.invite !== undefined && (yield* invites.isOpen(query.invite))) || (yield* settings.signupOpen),
          firstRun: yield* settings.firstRun
        }
      }))
  })
)
