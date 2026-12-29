import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer, Redacted } from "effect"
import { PersistedQueue } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { Ai } from "../src/ai/Ai.ts"
import { AiSettings } from "../src/ai/AiSettings.ts"
import { Address } from "../src/Address.ts"
import { AppConfig } from "../src/AppConfig.ts"
import { DatabaseLive } from "../src/Database.ts"
import { ReachPrivateNetworks, SafeFetch } from "../src/extract/SafeFetch.ts"
import { FileStorage } from "../src/files/FileStorage.ts"
import { Files } from "../src/files/Files.ts"
import { ApiTokens } from "../src/account/ApiTokens.ts"
import { Webhooks } from "../src/hooks/Webhooks.ts"
import { Rules } from "../src/rules/Rules.ts"
import { Feeds } from "../src/feeds/Feeds.ts"
import { Shares } from "../src/shares/Shares.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { JobQueueLive, Jobs } from "../src/jobs/Jobs.ts"
import { LibraryEvents } from "../src/library/Events.ts"
import type { Caller } from "../src/library/Changes.ts"
import { Library } from "../src/library/Library.ts"
import { KEEP_DELETED_FILES, PlatformLive } from "../src/Platform.ts"
import { Secrets } from "../src/Secrets.ts"
import { UserSettings } from "../src/UserSettings.ts"

/** On Cloudflare there's no disk, so files go to the test's own R2 bucket. */
export const onCloudflare = navigator.userAgent === "Cloudflare-Workers"
const storage = onCloudflare
  ? { s3: { bucket: "files", endpoint: undefined, region: undefined, accessKeyId: "", secretAccessKey: Redacted.make("") } }
  : {}

const library = (queues: typeof JobQueueLive) => Layer.mergeAll(Files.layer, Webhooks.layer, ApiTokens.layer, Rules.layer, Feeds.layer, Shares.layer.pipe(Layer.provide(Address.layer))).pipe(
  Layer.provideMerge(Layer.mergeAll(Library.layer, SafeFetch.layer, FileStorage.layer, UserSettings.layer)),
  Layer.provideMerge(Layer.mergeAll(LibraryEvents.layer, Jobs.layer, InstanceSettings.layer, AiSettings.layer, Ai.layer)),
  Layer.provideMerge(queues),
  Layer.provideMerge(DatabaseLive),
  Layer.provideMerge(Secrets.layer),
  Layer.provideMerge(PlatformLive),
  Layer.provideMerge(Layer.suspend(() => AppConfig.layerTest(mkdtempSync(join(tmpdir(), "aruvi-core-")), storage)))
)

/** An in-memory library with real SQL, queues and events. */
export const TestLibrary = library(JobQueueLive)

/**
 * The same library with its job queues in memory. The SQL queue store times
 * retries with the database's clock; this one uses Effect's, so `TestClock` drives them.
 */
export const TestLibraryOnTestClock = library(PersistedQueue.layer.pipe(Layer.provide(PersistedQueue.layerStoreMemory)))

/** For a test whose pages come from a server on this machine. */
export const reachFakeServers = Effect.provideService(ReachPrivateNetworks, true)

export const person = (userId: string): Caller => ({ userId, actor: { _tag: "Person", source: "web" } })
export const agent = (userId: string, reason?: string): Caller => ({
  userId,
  actor: { _tag: "Agent", clientId: "client-1", clientName: "Claude Code", source: "mcp" },
  reason
})

/**
 * Removes the files of deleted items. Where they're kept for a while first,
 * this also checks that nothing goes early.
 */
export const purgeDeleted = Effect.fnUntraced(function*(count: number) {
  const files = yield* Files
  if (KEEP_DELETED_FILES > 0) {
    expect(yield* files.purgeOrphans).toBe(0)
    yield* TestClock.adjust(KEEP_DELETED_FILES - 1)
    expect(yield* files.purgeOrphans).toBe(0)
    yield* TestClock.adjust(1)
  }
  expect(yield* files.purgeOrphans).toBe(count)
})
