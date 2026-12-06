import { Effect } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { SqlClient } from "effect/sql"

const headers = { "cache-control": "no-store" }

/**
 * For proxies, orchestrators and Docker's `HEALTHCHECK`: 200 while the server
 * answers and its database does, 503 otherwise. Needs no sign-in.
 */
export const HealthRoute = HttpRouter.add(
  "GET",
  "/health",
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql`SELECT 1`.pipe(
      Effect.as(HttpServerResponse.jsonUnsafe({ status: "ok" }, { headers })),
      Effect.catchCause((cause) =>
        Effect.logError("The health check couldn't reach the database.", cause).pipe(
          Effect.as(HttpServerResponse.jsonUnsafe({ status: "unavailable" }, { status: 503, headers }))
        )
      )
    )
  })
)
