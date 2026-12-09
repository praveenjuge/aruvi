import { Context, Effect, Schema } from "effect"
import { FetchFailed, type SafeFetch } from "./SafeFetch.ts"

const Available = Schema.Struct({
  archived_snapshots: Schema.Struct({
    closest: Schema.optional(Schema.Struct({
      available: Schema.Boolean,
      status: Schema.String,
      timestamp: Schema.String
    }))
  })
})
const decodeAvailable = Schema.decodeUnknownOption(Schema.fromJsonString(Available))

/** Where the Wayback Machine answers. Tests point it at a local server. */
export const WaybackHosts = Context.Reference<{ readonly api: string; readonly web: string }>("aruvi/WaybackHosts", {
  defaultValue: () => ({ api: "https://archive.org", web: "https://web.archive.org" })
})

/** A time as the Wayback Machine writes it: `yyyymmddhhmmss` in UTC. */
export const waybackTimestamp = (at: number) => new Date(at).toISOString().replace(/[^\d]/g, "").slice(0, 14)

const unreachable = (error: FetchFailed) =>
  new FetchFailed({ message: "The Wayback Machine couldn't be reached.", retryable: error.retryable })

const noCopy = () => new FetchFailed({ message: "The Wayback Machine has no copy of this page.", retryable: false })

/**
 * Reads the Wayback Machine's copy of a page closest to a time: its
 * availability API picks the copy, and the `id_` address serves the page as
 * it was, without the archive's own toolbar.
 */
export const waybackCopy = Effect.fn("Wayback.copy")(function*(
  get: SafeFetch["Service"]["get"],
  url: string,
  at: number
) {
  const hosts = yield* WaybackHosts
  const lookup = yield* get(
    `${hosts.api}/wayback/available?url=${encodeURIComponent(url)}&timestamp=${waybackTimestamp(at)}`,
    { maxBytes: 256 * 1024, accept: "application/json" }
  ).pipe(Effect.mapError(unreachable))
  const answer = decodeAvailable(new TextDecoder().decode(lookup.body))
  const closest = answer._tag === "Some" ? answer.value.archived_snapshots.closest : undefined
  if (closest === undefined || !closest.available || !closest.status.startsWith("2") || !/^\d{14}$/.test(closest.timestamp)) {
    return yield* noCopy()
  }
  const page = yield* get(`${hosts.web}/web/${closest.timestamp}id_/${url}`).pipe(
    Effect.mapError((error) => error.gone === true ? noCopy() : unreachable(error))
  )
  return { page, archiveUrl: `${hosts.web}/web/${closest.timestamp}/${url}` }
})
