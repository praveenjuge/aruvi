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

  const json = <T = any>(...args: Array<string>) => Effect.map(aruvi(...args, "--json"), (text) => JSON.parse(text) as T)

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

  return { app, fs, path, configPath, platform, runCli, aruvi, json, login, savedSignIn }
})

layer(TestApp.layer(), { buildPerTest: true })("aruvi", (it) => {
  it.effect("signs in with the device flow and keeps the sign-in private", () =>
    Effect.gen(function*() {
      const { aruvi, configPath, fs, login, savedSignIn } = yield* setup
      expect(yield* login).toBe(`Signed in to ${origin} as me@aruvi.test.`)
      expect((yield* savedSignIn).url).toBe(origin)
      expect((yield* fs.stat(configPath)).mode & 0o777).toBe(0o600)
      expect(yield* aruvi("whoami")).toBe(`me <me@aruvi.test> on ${origin}`)
    }))

  it.effect("refreshes a token that ran out and saves the new one", () =>
    Effect.gen(function*() {
      const { aruvi, login, savedSignIn } = yield* setup
      yield* login
      const first = (yield* savedSignIn).accessToken
      yield* TestClock.adjust("2 hours")
      expect(yield* aruvi("whoami")).toContain("me@aruvi.test")
      expect((yield* savedSignIn).accessToken).not.toBe(first)
    }))

  it.effect("saves into folders by path and edits items by short id", () =>
    Effect.gen(function*() {
      const { app, aruvi, fs, json, login, path } = yield* setup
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

      const bookmarks = path.join(app.dataDir, "bookmarks.html")
      expect(yield* aruvi("export", "bookmarks", "-o", bookmarks)).toBe(`Saved your library to ${bookmarks}`)
      expect(yield* fs.readFileString(bookmarks)).toContain("<DT><H3>design</H3>")
      const archive = path.join(app.dataDir, "library.tar.gz")
      yield* aruvi("export", "markdown", "-o", archive)
      expect([...(yield* fs.readFile(archive)).subarray(0, 2)]).toEqual([0x1f, 0x8b])
    }))

  it.effect("uploads an image file", () =>
    Effect.gen(function*() {
      const { app, fs, json, login, path, runCli } = yield* setup
      yield* login
      const image = path.join(app.dataDir, "pixel-art.png")
      yield* fs.writeFile(image, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]))
      const saved = yield* json("save", image)
      expect(saved.item).toMatchObject({ type: "image", title: "pixel art" })

      // A file over the server's limit is refused before it's read.
      const huge = path.join(app.dataDir, "huge.png")
      yield* fs.writeFile(huge, new Uint8Array(0))
      yield* fs.truncate(huge, 51 * 1024 * 1024)
      expect((yield* Effect.flip(runCli("save", huge))).message).toBe("Files can be at most 50 MB.")
      expect((yield* Effect.flip(runCli("import", huge))).message).toBe("Import files can be at most 20 MB.")
    }))

  it.effect("won't delete for good without --yes when nobody can answer", () =>
    Effect.gen(function*() {
      const { aruvi, json, login, runCli } = yield* setup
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
      const { runCli } = yield* setup
      const error = yield* Effect.flip(runCli("search"))
      expect(error.message).toBe("You're not signed in. Run `aruvi login <url>` first.")
    }))

  it.effect("checks the local server's health without a sign-in, failing on a 503", () =>
    Effect.gen(function*() {
      const { aruvi, platform } = yield* setup
      expect(yield* aruvi("health")).toBe("Aruvi is healthy.")
      const unhealthy = platform((async () => new Response(null, { status: 503 })) as unknown as typeof fetch)
      const error = yield* Effect.flip(Command.runWith(cli, { version: "test" })(["health"]).pipe(Effect.provide(unhealthy)))
      expect(error.message).toMatch(/^Aruvi at http:\/\/localhost:\d+\/health is unhealthy \(503\)\.$/)
    }))
})
