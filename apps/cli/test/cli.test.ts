import { CliServicesLive } from "@aruvi/core/Platform"
import { expect, layer } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Layer, Path } from "effect"
import { Command } from "effect/cli"
import { FetchHttpClient } from "effect/http"
import { TestClock, TestConsole } from "effect/testing"
import { client, origin, signedUp, TestApp } from "../../server/test/harness.ts"
import { cli } from "../src/Cli.ts"
import { ConfigFile } from "../src/Session.ts"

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

/** A person signed in on the test app, and the CLI on their computer, its requests going to the in-process app. */
const setup = Effect.gen(function*() {
  const app = yield* TestApp
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const person = yield* signedUp("me@aruvi.test")
  const terminal = yield* client
  const configPath = path.join(app.dataDir, "cli", "config.json")

  const platform = (fetch: typeof globalThis.fetch) =>
    Layer.mergeAll(
      CliServicesLive,
      Layer.succeed(ConfigFile, { path: configPath }),
      FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)))
    )

  const runCli = (...args: Array<string>) => Command.runWith(cli, { version: "test" })(args).pipe(Effect.provide(platform(terminal.webFetch)))

  /** Runs a command and returns what it printed to standard output. */
  const aruvi = (...args: Array<string>) =>
    Effect.gen(function*() {
      const before = (yield* TestConsole.logLines).length
      yield* runCli(...args)
      return (yield* TestConsole.logLines).slice(before).join("\n")
    })

  /** Runs `aruvi login`, approving its code in the browser the way a person would. */
  const login = Effect.gen(function*() {
    const fiber = yield* Effect.forkChild(aruvi("login", "localhost:4100", "--no-browser"))
    let code: string | undefined
    yield* advanceUntil(Effect.map(TestConsole.errorLines, (lines) => {
      code = /shows (\S+):/.exec(lines.join("\n"))?.[1]
      return code !== undefined
    }))
    yield* person.json(`/api/auth/device?user_code=${code}`)
    const approved = yield* person.json("/api/auth/device/approve", { method: "POST", body: { userCode: code } })
    expect(approved.status).toBe(200)
    yield* advanceUntil(Effect.sync(() => fiber.pollUnsafe() !== undefined))
    return yield* Fiber.join(fiber)
  })

  const savedSignIn = Effect.map(
    fs.readFileString(configPath),
    (text) => JSON.parse(text) as { url: string; accessToken: string }
  )

  return { aruvi, login, savedSignIn }
})

// Everything else `aruvi` does is checked against a real server in apps/e2e/tests/cli.
// Token expiry needs a clock the test controls, so it stays here.
layer(TestApp.layer(), { buildPerTest: true })("aruvi", (it) => {
  it.effect("refreshes a token that ran out and saves the new one", () =>
    Effect.gen(function*() {
      const { aruvi, login, savedSignIn } = yield* setup
      expect(yield* login).toBe(`Signed in to ${origin} as me@aruvi.test.`)
      const first = (yield* savedSignIn).accessToken
      yield* TestClock.adjust("2 hours")
      expect(yield* aruvi("whoami")).toContain("me@aruvi.test")
      expect((yield* savedSignIn).accessToken).not.toBe(first)
    }))
})
