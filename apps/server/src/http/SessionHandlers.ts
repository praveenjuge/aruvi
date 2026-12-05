import { Api } from "@aruvi/api/Api"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { authenticate } from "./Authenticate.ts"

export const SessionHandlers = HttpApiBuilder.group(
  Api,
  "session",
  Effect.fn(function*(handlers) {
    const settings = yield* InstanceSettings
    const sql = yield* SqlClient.SqlClient

    return handlers.handle("get", () =>
      Effect.gen(function*() {
        // A browser session or an agent's token, so the CLI can say who it's signed in as.
        const who = yield* authenticate
        const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM user`.pipe(Effect.orDie)
        const firstRun = (count?.n ?? 0) === 0
        return {
          user: who?.user ?? null,
          signupOpen: firstRun || (yield* settings.signupOpen),
          firstRun
        }
      }))
  })
)
