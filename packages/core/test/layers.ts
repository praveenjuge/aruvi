import { Layer } from "effect"
import { AppConfig } from "../src/AppConfig.ts"
import { DatabaseLive } from "../src/Database.ts"
import { SafeFetch } from "../src/extract/SafeFetch.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { JobQueueLive } from "../src/JobQueue.ts"
import { Jobs } from "../src/jobs/Jobs.ts"
import { LibraryEvents } from "../src/library/Events.ts"
import { Library, type Caller } from "../src/library/Library.ts"

/** An in-memory library with real SQL, queues and events. */
export const TestLibrary = Layer.mergeAll(Library.layer, SafeFetch.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(LibraryEvents.layer, Jobs.layer, InstanceSettings.layer)),
  Layer.provideMerge(JobQueueLive),
  Layer.provideMerge(DatabaseLive),
  Layer.provideMerge(AppConfig.layerTest("/tmp/aruvi-core-test"))
)

export const person = (userId: string): Caller => ({ userId, actor: { _tag: "Person", source: "web" } })
export const agent = (userId: string, reason?: string): Caller => ({
  userId,
  actor: { _tag: "Agent", clientId: "client-1", clientName: "Claude Code", source: "mcp" },
  reason
})
