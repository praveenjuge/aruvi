import { expect, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { TestClock } from "effect/testing"
import { HttpServerResponse } from "effect/http"
import { AppConfig } from "../src/AppConfig.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { availableUpdate, checkForUpdate, isNewer } from "../src/ops/Updates.ts"
import { fakeServer } from "./FakeServer.ts"
import { backupsDir, dailyBackup, lastBackupAt } from "../src/ops/Backups.ts"
import { Library } from "../src/library/Library.ts"
import { person, TestLibrary } from "./layers.ts"

layer(TestLibrary, { buildPerTest: true })("Backups and updates", (it) => {
  it.effect("keeps one copy a day, the newest few, each a whole database", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* (yield* Library).saveNote(person("alice"), { note: "Keep me safe" })
      expect(yield* lastBackupAt).toBeNull()
      const first = yield* dailyBackup(2)
      expect(first).toMatch(/aruvi-1970-01-01\.db$/)
      // Running again the same day does nothing.
      expect(yield* dailyBackup(2)).toBeUndefined()
      for (let day = 0; day < 3; day++) {
        yield* TestClock.adjust("1 day")
        yield* dailyBackup(2)
      }
      const dir = yield* backupsDir
      expect((yield* fs.readDirectory(dir)).sort()).toEqual(["aruvi-1970-01-03.db", "aruvi-1970-01-04.db"])
      const info = yield* fs.stat(path.join(dir, "aruvi-1970-01-04.db"))
      expect(Number(info.size)).toBeGreaterThan(0)
      expect(info.mode & 0o077).toBe(0)
      expect(yield* lastBackupAt).not.toBeNull()
      expect(yield* dailyBackup(0)).toBeUndefined()
    }))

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
