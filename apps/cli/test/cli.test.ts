import { NodeServices } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer } from "effect"
import { Command } from "effect/cli"
import { FetchHttpClient } from "effect/http"
import { TestClock, TestConsole } from "effect/testing"
import type { ActivityEntry, ItemDetail } from "@aruvi/api/domain/Item"
import { cli } from "../src/Cli.ts"
import { activityLines, itemLines } from "../src/Format.ts"
import { ConfigFile } from "../src/Session.ts"

const url = "https://aruvi.example.com"

const fakeAruvi = () => {
  let token = "first"
  const refreshes: Array<Record<string, string>> = []
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === "/api/auth/oauth2/token") {
      refreshes.push(Object.fromEntries(new URLSearchParams(await request.text())))
      token = "second"
      return Response.json({ access_token: token, refresh_token: "refresh-2", expires_in: 3600 })
    }
    const signedIn = request.headers.get("authorization") === `Bearer ${token}`
    const user = signedIn ? { id: "u1", email: "me@aruvi.test", role: "admin" } : null
    return Response.json({ api: 1, user, registration: "closed", email: "ready", addresses: null, linkFor: null })
  }) as typeof globalThis.fetch
  return { fetch, refreshes }
}

// Everything else `aruvi` does is checked against a real Aruvi in apps/e2e/tests/cli.
// Token expiry needs a clock the test controls, so it stays here.
it.effect("refreshes a token that ran out and saves the new one", () =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const file = `${yield* fs.makeTempDirectoryScoped({ prefix: "aruvi-cli-" })}/config.json`
    yield* fs.writeFileString(file, JSON.stringify({ url, accessToken: "first", refreshToken: "refresh-1", expiresAt: 3_600_000 }))
    const { fetch, refreshes } = fakeAruvi()
    const whoami = Command.runWith(cli, { version: "test" })(["whoami"]).pipe(Effect.provide(Layer.mergeAll(
      Layer.succeed(ConfigFile, { path: file }),
      FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)))
    )))

    yield* whoami
    expect(refreshes).toEqual([])
    yield* TestClock.adjust("2 hours")
    yield* whoami
    expect(refreshes).toMatchObject([{ grant_type: "refresh_token", refresh_token: "refresh-1", client_id: "aruvi-cli" }])
    expect(yield* TestConsole.logLines).toEqual([`me@aruvi.test on ${url}`, `me@aruvi.test on ${url}`])
    expect(JSON.parse(yield* fs.readFileString(file))).toMatchObject({ accessToken: "second", refreshToken: "refresh-2" })
  }).pipe(Effect.provide(NodeServices.layer)))

it("lets no title or activity line command the terminal, or pass for a line of its own", () => {
  const title = "Falls\u001b]52;c;eA==\u0007\u009b2J\nfake  line"
  const item = { id: "0193-12345678", title, url: null, type: "note", tags: [] } as unknown as ItemDetail
  const entry = { id: "0193-12345678", createdAt: 0, actorKind: "person", summary: title, reason: null, undoneAt: null } as unknown as ActivityEntry
  for (const text of [itemLines([item]), activityLines([entry])]) {
    expect(text).toContain("Falls]52;c;eA==2J fake line")
    expect(text).not.toMatch(/\p{Cc}/u)
  }
})
