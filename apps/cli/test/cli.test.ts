import { BunServices } from "@effect/platform-bun"
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, Layer } from "effect"
import { Command } from "effect/cli"
import { FetchHttpClient } from "effect/http"
import { TestClock, TestConsole } from "effect/testing"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { type Client, makeTestApp, origin } from "../../server/test/harness.ts"
import { cli } from "../src/Cli.ts"
import { ConfigFile } from "../src/Session.ts"

let app: ReturnType<typeof makeTestApp>
let person: Client
let configPath: string

beforeEach(async () => {
  app = makeTestApp()
  person = app.client()
  await person.signUp("me@aruvi.test")
  configPath = NodePath.join(app.dataDir, "cli", "config.json")
})
afterEach(() => app.close())

/** The CLI's platform, with its HTTP requests going to the in-process app. */
const platform = () =>
  Layer.mergeAll(
    BunServices.layer,
    Layer.succeed(ConfigFile, { path: configPath }),
    FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, app.client().webFetch)))
  )

const runCli = (...args: Array<string>) => Command.runWith(cli, { version: "test" })(args).pipe(Effect.provide(platform()))

/** Runs a command and returns what it printed to standard output. */
const aruvi = (...args: Array<string>) =>
  Effect.gen(function*() {
    const before = (yield* TestConsole.logLines).length
    yield* runCli(...args)
    return (yield* TestConsole.logLines).slice(before).join("\n")
  })

/** Moves the test clock a second at a time until `done` holds, letting real requests finish between steps. */
const advanceUntil = (done: Effect.Effect<boolean>) =>
  Effect.gen(function*() {
    for (let step = 0; step < 60; step++) {
      if (yield* done) return
      yield* TestClock.adjust("1 second")
      yield* TestClock.withLive(Effect.sleep("20 millis"))
    }
    return yield* Effect.die("Waited 60 test seconds")
  })

/** Runs `aruvi login`, approving its code in the browser the way a person would. */
const login = Effect.gen(function*() {
  const fiber = yield* Effect.forkChild(aruvi("login", "localhost:4100", "--no-browser"))
  let code: string | undefined
  yield* advanceUntil(Effect.map(TestConsole.errorLines, (lines) => {
    code = /shows (\S+):/.exec(lines.join("\n"))?.[1]
    return code !== undefined
  }))
  yield* Effect.promise(async () => {
    await person.json(`/api/auth/device?user_code=${code}`)
    const approved = await person.json("/api/auth/device/approve", { method: "POST", body: { userCode: code } })
    expect(approved.status).toBe(200)
  })
  yield* advanceUntil(Effect.sync(() => fiber.pollUnsafe() !== undefined))
  return yield* Fiber.join(fiber)
})

const savedSignIn = () => JSON.parse(NodeFs.readFileSync(configPath, "utf8")) as { url: string; accessToken: string }

// Everything else `aruvi` does is checked against a real server in e2e/tests/cli.
// Token expiry needs a clock the test controls, so it stays here.
describe("aruvi", () => {
  it.effect("refreshes a token that ran out and saves the new one", () =>
    Effect.gen(function*() {
      expect(yield* login).toBe(`Signed in to ${origin} as me@aruvi.test.`)
      const first = savedSignIn().accessToken
      yield* TestClock.adjust("2 hours")
      expect(yield* aruvi("whoami")).toContain("me@aruvi.test")
      expect(savedSignIn().accessToken).not.toBe(first)
    }))
})
