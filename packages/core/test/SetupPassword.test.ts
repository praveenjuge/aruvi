import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Redacted } from "effect"
import { SetupPassword } from "../src/account/SetupPassword.ts"
import { AppConfig } from "../src/AppConfig.ts"
import { PlatformLive } from "../src/Platform.ts"

const setup = (setupPassword: string | undefined) =>
  SetupPassword.layer.pipe(
    Layer.provide(AppConfig.layerTest("", { setupPassword: setupPassword === undefined ? undefined : Redacted.make(setupPassword) })),
    Layer.provide(PlatformLive)
  )

const tried = (setupPassword: string | undefined, guess: string) =>
  Effect.gen(function*() {
    const { state, check } = yield* SetupPassword
    return { state, right: yield* check(guess) }
  }).pipe(Effect.provide(setup(setupPassword)))

describe("SetupPassword", () => {
  it.effect("is only right when it's the owner's, and never when it's unset or too short", () =>
    Effect.gen(function*() {
      expect(yield* tried("a long enough one", "a long enough one")).toEqual({ state: "password", right: true })
      expect(yield* tried("a long enough one", "another one")).toEqual({ state: "password", right: false })
      // An empty guess mustn't match an unset password.
      expect(yield* tried("", "")).toEqual({ state: "missing", right: false })
      expect(yield* tried("short", "short")).toEqual({ state: "missing", right: false })
      expect(yield* tried(undefined, "")).toEqual({ state: "none", right: false })
    }))
})
