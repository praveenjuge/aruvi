import { Effect, Layer } from "effect"
import { PersistedQueue } from "effect/persistence"
import { Ai } from "../src/ai/Ai.ts"
import { WorkersAi } from "../src/ai/WorkersAi.ts"
import { ApiTokens } from "../src/account/ApiTokens.ts"
import { InstanceSettings } from "../src/account/InstanceSettings.ts"
import { Libraries } from "../src/account/Libraries.ts"
import { Usage } from "../src/account/Usage.ts"
import { Hosting } from "../src/ops/Hosting.ts"
import { Address } from "../src/Address.ts"
import { AppConfig } from "../src/AppConfig.ts"
import { AccountsDatabase, LibraryDatabase } from "../src/Database.ts"
import { SafeFetch } from "../src/extract/SafeFetch.ts"
import { FileStorage } from "../src/files/FileStorage.ts"
import { Files } from "../src/files/Files.ts"
import { Webhooks } from "../src/hooks/Webhooks.ts"
import { Rules } from "../src/rules/Rules.ts"
import { Feeds } from "../src/feeds/Feeds.ts"
import { Shares } from "../src/shares/Shares.ts"
import { JobQueueLive, Jobs } from "../src/jobs/Jobs.ts"
import { LibraryEvents } from "../src/library/Events.ts"
import type { Caller } from "../src/library/Changes.ts"
import { Library } from "../src/library/Library.ts"
import { Owner } from "../src/Owner.ts"
import { DurableStorage, FilesBucket, PlatformLive } from "../src/Platform.ts"
import { LibraryTerms } from "../src/Terms.ts"
import { UserSettings } from "../src/UserSettings.ts"
import { WriteQuota } from "../src/WriteQuota.ts"

type Cloudflare = DurableStorage | FilesBucket | WorkersAi | WriteQuota | LibraryTerms

/** What each test is given by `cloudflare/vitest.ts`, unless it brings its own, such as an AI that answers. */
const CloudflareLive = Layer.effectContext(Effect.context<Cloudflare>()) as unknown as Layer.Layer<Cloudflare>

const library = (queues: typeof JobQueueLive) => Layer.mergeAll(Files.layer, Webhooks.layer, Rules.layer, Feeds.layer, Shares.layer.pipe(Layer.provide(Address.layerOf("http://localhost:4100")))).pipe(
  Layer.provideMerge(Layer.mergeAll(Library.layer, SafeFetch.layer, FileStorage.layer, UserSettings.layer)),
  Layer.provideMerge(Layer.mergeAll(LibraryEvents.layer, Jobs.layer, Ai.layer)),
  Layer.provideMerge(queues),
  Layer.provideMerge(LibraryDatabase),
  Layer.provideMerge(Layer.merge(PlatformLive, Layer.succeed(Owner, { userId: "alice" }))),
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

/** The accounts, whose own database has written nothing. */
export const TestAccounts = Layer.mergeAll(ApiTokens.layer, Usage.layer).pipe(
  Layer.provideMerge(InstanceSettings.layer),
  Layer.provideMerge(AccountsDatabase),
  Layer.provide(Layer.succeed(Libraries, { note: () => Effect.void, catchUp: () => Effect.void, hangUp: () => Effect.void, erase: () => Effect.void })),
  Layer.provide(Layer.succeed(Hosting, { databaseBytes: () => 0, rowsWritten: () => 0, source: null, backedUpAt: async () => null })),
  Layer.provideMerge(PlatformLive),
  Layer.provideMerge(CloudflareLive)
)

export const person: Caller = { actor: { _tag: "Person", source: "web" } }
export const agent = (reason?: string): Caller => ({
  actor: { _tag: "Agent", clientId: "client-1", clientName: "Claude Code", source: "mcp" },
  reason
})
