import { HttpServicesLive } from "@aruvi/core/Platform"
import { describe, expect, it, layer } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { SqlClient, SqlError, Statement } from "effect/sql"
import { HealthRoute } from "../src/http/HealthRoute.ts"
import { client, origin, TestApp } from "./harness.ts"

layer(TestApp.layer(), { buildPerTest: true })("/health", (it) => {
  it.effect("answers without a sign-in, ahead of the web app", () =>
    Effect.gen(function*() {
      const response = yield* (yield* client).fetch("/health")
      expect(response.status).toBe(200)
      expect(response.headers["cache-control"]).toBe("no-store")
      expect(yield* response.json).toEqual({ status: "ok" })
    }))
})

describe("/health without a database", () => {
  it.effect("answers 503 when the database doesn't", () =>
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
        HealthRoute.pipe(Layer.provideMerge(unreachable), Layer.provide(HttpServicesLive)),
        { disableLogger: true }
      )
      yield* Effect.addFinalizer(() => Effect.promise(dispose))
      const response = yield* Effect.promise(() => handler(new Request(`${origin}/health`)))
      expect(response.status).toBe(503)
      expect(yield* Effect.promise(() => response.json())).toEqual({ status: "unavailable" })
    }).pipe(Effect.scoped))
})
