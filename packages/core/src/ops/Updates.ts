import { Effect } from "effect"
import { Hosting } from "./Hosting.ts"
import { updatesPage } from "./UpdateWorkflow.ts"

/** Whether this copy takes new releases by itself, and the page on GitHub to change that or to update now. */
export const automaticUpdates = Hosting.pipe(
  Effect.map((hosting) => hosting.source === null ? null : { on: hosting.source.updates, url: updatesPage(hosting.source) })
)
