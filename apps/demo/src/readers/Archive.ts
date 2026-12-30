import { Effect } from "effect"

/** Stands in for `core/snapshot/Archive.ts`: the demo keeps no page snapshots. */
export const MAX_SNAPSHOT_SIZE = 0
// oxlint-disable-next-line effecttsgo/lazy-effect -- called like the module it stands in for
export const archivePage = () => Effect.succeed(new Uint8Array(1))
