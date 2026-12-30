import { Api } from "@aruvi/api/Api"
import { Invites } from "@aruvi/core/account/Invites"
import { OpenSignup } from "@aruvi/core/account/OpenSignup"
import { firstRun, SetupPassword } from "@aruvi/core/account/SetupPassword"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { Auth } from "../Auth.ts"
import { Who } from "./Who.ts"

export const SessionHandlers = HttpApiBuilder.group(
  Api,
  "session",
  Effect.fn(function*(handlers) {
    const sql = yield* SqlClient.SqlClient
    const invites = yield* Invites
    const places = yield* OpenSignup
    const setup = yield* SetupPassword
    const auth = yield* Auth
    const { ask } = yield* Who

    return handlers.handle("get", ({ query }) =>
      Effect.gen(function*() {
        // A browser session or an agent's token, so the CLI can say who it's signed in as.
        const who = yield* ask
        const isFirst = yield* firstRun.pipe(Effect.provideService(SqlClient.SqlClient, sql))
        return {
          user: who?.user ?? null,
          signupOpen: isFirst ? setup.state !== "missing" : yield* query.invite === undefined ? places.isOpen : invites.isOpen(query.invite),
          firstRun: isFirst,
          setup: setup.state,
          resetFor: query.reset === undefined ? null : (yield* auth.resetFor(query.reset)) ?? null
        }
      }))
  })
)
