import { Api } from "@aruvi/api/Api"
import { Email } from "@aruvi/core/account/Email"
import { Registration } from "@aruvi/core/account/Registration"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Auth } from "../Auth.ts"
import { Who } from "./Who.ts"

export const SessionHandlers = HttpApiBuilder.group(
  Api,
  "session",
  Effect.fn(function*(handlers) {
    const email = yield* Email
    const registration = yield* Registration
    const auth = yield* Auth
    const { ask } = yield* Who

    return handlers.handle("get", ({ query }) =>
      Effect.gen(function*() {
        // A browser session or an agent's token, so the CLI can say who it's signed in as.
        const who = yield* ask
        const emailState = yield* email.state
        return {
          user: who?.user ?? null,
          registration: yield* registration.state,
          email: emailState,
          addresses: emailState === "missing" ? email.addresses : null,
          linkFor: query.link === undefined ? null : (yield* auth.linkFor(query.link)) ?? null
        }
      }))
  })
)
