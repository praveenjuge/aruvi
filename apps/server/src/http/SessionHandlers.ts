import { Api } from "@aruvi/api/Api"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { authenticate } from "./Authenticate.ts"

export const SessionHandlers = HttpApiBuilder.group(
  Api,
  "session",
  Effect.fn(function*(handlers) {
    const settings = yield* InstanceSettings

    return handlers.handle("get", () =>
      Effect.gen(function*() {
        // A browser session or an agent's token, so the CLI can say who it's signed in as.
        const who = yield* authenticate
        return {
          user: who?.user ?? null,
          signupOpen: yield* settings.signupOpen,
          firstRun: yield* settings.firstRun
        }
      }))
  })
)
