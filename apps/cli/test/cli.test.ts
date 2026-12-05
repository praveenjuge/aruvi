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

const json = <T = any>(...args: Array<string>) => Effect.map(aruvi(...args, "--json"), (text) => JSON.parse(text) as T)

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

describe("aruvi", () => {
  it.effect("signs in with the device flow and keeps the sign-in private", () =>
    Effect.gen(function*() {
      expect(yield* login).toBe(`Signed in to ${origin} as me@aruvi.test.`)
      expect(savedSignIn().url).toBe(origin)
      expect(NodeFs.statSync(configPath).mode & 0o777).toBe(0o600)
      expect(yield* aruvi("whoami")).toBe(`me <me@aruvi.test> on ${origin}`)
    }))

  it.effect("refreshes a token that ran out and saves the new one", () =>
    Effect.gen(function*() {
      yield* login
      const first = savedSignIn().accessToken
      yield* TestClock.adjust("2 hours")
      expect(yield* aruvi("whoami")).toContain("me@aruvi.test")
      expect(savedSignIn().accessToken).not.toBe(first)
    }))

  it.effect("saves into folders by path and edits items by short id", () =>
    Effect.gen(function*() {
      yield* login
      yield* aruvi("folders", "create", "work/design")
      const saved = yield* json("save", "https://example.com/a", "--folder", "work/design", "--tag", "keep", "--tag", "drop")
      const short = saved.item.id.slice(-8)
      const list = yield* aruvi("search")
      expect(list).toMatch(new RegExp(`^${short}  https://example\\.com/a\\s+example\\.com\\s+#drop #keep$`))

      yield* aruvi("edit", short, "--title", "Renamed", "--tag", "new", "--untag", "drop")
      const item = yield* json("get", short)
      expect(item).toMatchObject({ title: "Renamed", folderId: saved.item.folderId })
      expect(item.tags.map((t: { name: string }) => t.name).toSorted()).toEqual(["keep", "new"])
      expect(yield* aruvi("get", short)).toContain("in work/design")
      expect(yield* aruvi("undo")).toBe("Undid: Edited “https://example.com/a”")
      expect((yield* json("get", short)).title).toBe("")

      // Tags alone go through the bulk endpoint, which must leave the folder alone too.
      yield* aruvi("edit", short, "--tag", "more")
      expect((yield* json("get", short)).folderId).toBe(saved.item.folderId)

      const bookmarks = NodePath.join(app.dataDir, "bookmarks.html")
      expect(yield* aruvi("export", "bookmarks", "-o", bookmarks)).toBe(`Saved your library to ${bookmarks}`)
      expect(NodeFs.readFileSync(bookmarks, "utf8")).toContain('<DT><H3>design</H3>')
      const archive = NodePath.join(app.dataDir, "library.tar.gz")
      yield* aruvi("export", "markdown", "-o", archive)
      expect([...NodeFs.readFileSync(archive).subarray(0, 2)]).toEqual([0x1f, 0x8b])
    }))

  it.effect("won't delete for good without --yes when nobody can answer", () =>
    Effect.gen(function*() {
      yield* login
      const { item } = yield* json("save", "--note", "keep me")
      yield* aruvi("trash", item.id)
      const refused = yield* Effect.flip(runCli("delete", item.id))
      expect(refused.message).toBe("This can't be undone. Add --yes to go ahead.")
      expect((yield* json("get", item.id)).state).toBe("trashed")
      yield* aruvi("delete", item.id, "--yes")
      expect((yield* Effect.flip(runCli("get", item.id))).message).toBe("That item doesn't exist.")
    }))

  it.effect("says how to sign in when it isn't", () =>
    Effect.gen(function*() {
      const error = yield* Effect.flip(runCli("search"))
      expect(error.message).toBe("You're not signed in. Run `aruvi login <url>` first.")
    }))

  it.effect("checks the local server's health without a sign-in, failing on a 503", () =>
    Effect.gen(function*() {
      expect(yield* aruvi("health")).toBe("Aruvi is healthy.")
      const unhealthy = Layer.mergeAll(
        BunServices.layer,
        Layer.succeed(ConfigFile, { path: configPath }),
        FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, (async () => new Response(null, { status: 503 })) as unknown as typeof fetch)))
      )
      const error = yield* Effect.flip(Command.runWith(cli, { version: "test" })(["health"]).pipe(Effect.provide(unhealthy)))
      expect(error.message).toMatch(/^Aruvi at http:\/\/localhost:\d+\/health is unhealthy \(503\)\.$/)
    }))
})
