import { BunHttpServer } from "@effect/platform-bun"
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { SqlClient, SqlError, Statement } from "effect/sql"
import { HealthRoute } from "../src/http/HealthRoute.ts"
import { makeTestApp, origin } from "./harness.ts"

describe("/health", () => {
  let app: ReturnType<typeof makeTestApp>
  beforeEach(() => {
    app = makeTestApp()
  })
  afterEach(() => app.close())

  it.effect("answers without a sign-in, ahead of the web app", () =>
    Effect.gen(function*() {
      const response = yield* Effect.promise(() => app.client().fetch("/health"))
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toBe("no-store")
      expect(yield* Effect.promise(() => response.json())).toEqual({ status: "ok" })
    }))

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
        HealthRoute.pipe(Layer.provideMerge(unreachable), Layer.provide(BunHttpServer.layerHttpServices)),
        { disableLogger: true }
      )
      yield* Effect.addFinalizer(() => Effect.promise(dispose))
      const response = yield* Effect.promise(() => handler(new Request(`${origin}/health`)))
      expect(response.status).toBe(503)
      expect(yield* Effect.promise(() => response.json())).toEqual({ status: "unavailable" })
    }).pipe(Effect.scoped))
})
