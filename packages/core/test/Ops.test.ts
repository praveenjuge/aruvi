import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { HttpServerResponse } from "effect/http"
import { AppConfig } from "../src/AppConfig.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { availableUpdate, checkForUpdate, isNewer } from "../src/ops/Updates.ts"
import { fakeServer } from "./FakeServer.ts"
import { TestLibrary } from "./layers.ts"

layer(TestLibrary, { buildPerTest: true })("Updates", (it) => {
  it.effect("tells the admin about a newer release only once they turn the check on, asking at most daily", () =>
    Effect.gen(function*() {
      expect(isNewer("0.3.0", "0.2.9")).toBe(true)
      expect(isNewer("v0.2.10", "0.2.9")).toBe(true)
      expect(isNewer("0.2.9", "0.2.9")).toBe(false)
      expect(isNewer("0.3.0", "dev")).toBe(false)
      let asked = 0
      const url = yield* fakeServer(Effect.sync(() => {
        asked++
        return HttpServerResponse.jsonUnsafe({ tag_name: "v9.0.0", html_url: "https://github.com/praveenjuge/aruvi/releases/tag/v9.0.0" })
      }))
      const settings = yield* InstanceSettings
      const withVersion = Effect.provideService(AppConfig, { ...(yield* AppConfig), version: "0.2.0" })
      yield* checkForUpdate(url).pipe(TestClock.withLive)
      expect(asked).toBe(0)
      yield* settings.update({ updateCheck: true })
      yield* checkForUpdate(url).pipe(TestClock.withLive)
      yield* checkForUpdate(url).pipe(TestClock.withLive)
      expect(asked).toBe(1)
      expect(yield* withVersion(availableUpdate)).toEqual({ version: "9.0.0", url: "https://github.com/praveenjuge/aruvi/releases/tag/v9.0.0" })
      yield* settings.update({ updateCheck: false })
      expect(yield* withVersion(availableUpdate)).toBeNull()
    }))
})
