import { Effect } from "effect"
import { Hosting } from "./Hosting.ts"
import { updatesPage } from "./UpdateWorkflow.ts"

export const automaticUpdates = Hosting.pipe(
  Effect.map((hosting) => hosting.source === null ? null : { on: hosting.source.updates, url: updatesPage(hosting.source) })
)
