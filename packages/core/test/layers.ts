import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Layer } from "effect"
import { Ai } from "../src/ai/Ai.ts"
import { AiSettings } from "../src/ai/AiSettings.ts"
import { AppConfig } from "../src/AppConfig.ts"
import { DatabaseLive } from "../src/Database.ts"
import { SafeFetch } from "../src/extract/SafeFetch.ts"
import { FileStorage } from "../src/files/FileStorage.ts"
import { Files } from "../src/files/Files.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { JobQueueLive, Jobs } from "../src/jobs/Jobs.ts"
import { LibraryEvents } from "../src/library/Events.ts"
import { Library, type Caller } from "../src/library/Library.ts"
import { PlatformLive } from "../src/Platform.ts"
import { Secrets } from "../src/Secrets.ts"

/** An in-memory library with real SQL, queues and events. */
export const TestLibrary = Files.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(Library.layer, SafeFetch.layer, FileStorage.layer)),
  Layer.provideMerge(Layer.mergeAll(LibraryEvents.layer, Jobs.layer, InstanceSettings.layer, AiSettings.layer, Ai.layer)),
  Layer.provideMerge(JobQueueLive),
  Layer.provideMerge(DatabaseLive),
  Layer.provideMerge(Secrets.layer),
  Layer.provideMerge(PlatformLive),
  Layer.provideMerge(Layer.suspend(() => AppConfig.layerTest(mkdtempSync(join(tmpdir(), "aruvi-core-")))))
)

export const person = (userId: string): Caller => ({ userId, actor: { _tag: "Person", source: "web" } })
export const agent = (userId: string, reason?: string): Caller => ({
  userId,
  actor: { _tag: "Agent", clientId: "client-1", clientName: "Claude Code", source: "mcp" },
  reason
})
