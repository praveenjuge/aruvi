import { Effect, Layer } from "effect"
import { PersistedQueue } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { Ai } from "../src/ai/Ai.ts"
import { AiSettings } from "../src/ai/AiSettings.ts"
import { WorkersAi } from "../src/ai/WorkersAi.ts"
import { Address } from "../src/Address.ts"
import { AppConfig } from "../src/AppConfig.ts"
import { DatabaseLive } from "../src/Database.ts"
import { SafeFetch } from "../src/extract/SafeFetch.ts"
import { FileStorage } from "../src/files/FileStorage.ts"
import { Files } from "../src/files/Files.ts"
import { ApiTokens } from "../src/account/ApiTokens.ts"
import { Webhooks } from "../src/hooks/Webhooks.ts"
import { Rules } from "../src/rules/Rules.ts"
import { Feeds } from "../src/feeds/Feeds.ts"
import { Shares } from "../src/shares/Shares.ts"
import { JobQueueLive, Jobs } from "../src/jobs/Jobs.ts"
import { LibraryEvents } from "../src/library/Events.ts"
import type { Caller } from "../src/library/Changes.ts"
import { Library } from "../src/library/Library.ts"
import { DurableStorage, FilesBucket, KEEP_DELETED_FILES, PlatformLive } from "../src/Platform.ts"
import { Hosting } from "../src/ops/Hosting.ts"
import { Secrets } from "../src/Secrets.ts"
import { UserSettings } from "../src/UserSettings.ts"
import { WriteQuota } from "../src/WriteQuota.ts"

type Cloudflare = DurableStorage | FilesBucket | WorkersAi | WriteQuota | Hosting

/** What each test is given by `cloudflare/vitest.ts`, unless it brings its own, such as an AI that answers. */
const CloudflareLive = Layer.effectContext(Effect.context<Cloudflare>()) as unknown as Layer.Layer<Cloudflare>

const library = (queues: typeof JobQueueLive) => Layer.mergeAll(Files.layer, Webhooks.layer, ApiTokens.layer, Rules.layer, Feeds.layer, Shares.layer.pipe(Layer.provide(Address.layerOf("http://localhost:4100")))).pipe(
  Layer.provideMerge(Layer.mergeAll(Library.layer, SafeFetch.layer, FileStorage.layer, UserSettings.layer)),
  Layer.provideMerge(Layer.mergeAll(LibraryEvents.layer, Jobs.layer, AiSettings.layer, Ai.layer)),
  Layer.provideMerge(queues),
  Layer.provideMerge(DatabaseLive),
  Layer.provideMerge(Secrets.layer),
  Layer.provideMerge(PlatformLive),
  Layer.provideMerge(AppConfig.layerTest()),
  Layer.provideMerge(CloudflareLive)
)

/** An in-memory library with real SQL, queues and events. */
export const TestLibrary = library(JobQueueLive)

/**
 * The same library with its job queues in memory. The SQL queue store times
 * retries with the database's clock; this one uses Effect's, so `TestClock` drives them.
 */
export const TestLibraryOnTestClock = library(PersistedQueue.layer.pipe(Layer.provide(PersistedQueue.layerStoreMemory)))

export const person = (userId: string): Caller => ({ userId, actor: { _tag: "Person", source: "web" } })
export const agent = (userId: string, reason?: string): Caller => ({
  userId,
  actor: { _tag: "Agent", clientId: "client-1", clientName: "Claude Code", source: "mcp" },
  reason
})

/** Removes the files of deleted items, and checks that nothing goes early. */
export const purgeDeleted = Effect.fnUntraced(function*(count: number) {
  const files = yield* Files
  expect(yield* files.purgeOrphans).toBe(0)
  yield* TestClock.adjust(KEEP_DELETED_FILES - 1)
  expect(yield* files.purgeOrphans).toBe(0)
  yield* TestClock.adjust(1)
  expect(yield* files.purgeOrphans).toBe(count)
})
