import { Api } from "@aruvi/core/api/Api"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { Auth } from "../Auth.ts"

export const SessionHandlers = HttpApiBuilder.group(
  Api,
  "session",
  Effect.fn(function*(handlers) {
    const auth = yield* Auth
    const settings = yield* InstanceSettings
    const sql = yield* SqlClient.SqlClient

    return handlers.handle("get", () =>
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const user = yield* auth.sessionUser(new Headers(request.headers as Record<string, string>))
        const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM user`.pipe(Effect.orDie)
        const firstRun = (count?.n ?? 0) === 0
        return {
          user: user ?? null,
          signupOpen: firstRun || (yield* settings.signupOpen),
          firstRun
        }
      }))
  })
)
