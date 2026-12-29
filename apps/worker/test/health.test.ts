import { FilesBucket, HttpServicesLive } from "@aruvi/core/Platform"
import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { SqlClient, SqlError, Statement } from "effect/sql"
import { HealthRoute } from "../src/server/http/HealthRoute.ts"
import { env } from "cloudflare:workers"
import { describe, expect, it } from "vitest"

// A healthy /health is checked end to end in apps/e2e/tests/api; a database that fails needs a fake.
describe("/health without a database", () => {
  it("answers 503 when the database doesn't", () =>
    Effect.gen(function*() {
      const unreachable = Layer.effect(
        SqlClient.SqlClient,
        SqlClient.make({
          acquirer: Effect.fail(new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: "closed" }) })),
          compiler: Statement.makeCompilerSqlite(),
          driver: "test",
          spanAttributes: []
        })
      ).pipe(Layer.provide(Reactivity.layer))
      const { dispose, handler } = HttpRouter.toWebHandler(
        HealthRoute.pipe(Layer.provideMerge(unreachable), Layer.provide(HttpServicesLive), Layer.provide(Layer.succeed(FilesBucket, env.FILES))),
        { disableLogger: true }
      )
      yield* Effect.addFinalizer(() => Effect.promise(dispose))
      const response = yield* Effect.promise(() => handler(new Request(`https://aruvi.example.com/health`)))
      expect(response.status).toBe(503)
      expect(yield* Effect.promise(() => response.json())).toEqual({ status: "unavailable" })
    }).pipe(Effect.scoped, Effect.runPromise))
})
