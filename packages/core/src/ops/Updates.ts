import { Clock, Effect, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { SqlClient } from "effect/sql"
import { AppConfig } from "../AppConfig.ts"
import { InstanceSettings } from "../InstanceSettings.ts"
import { Hosting } from "./Hosting.ts"
import { updatesPage } from "./UpdateWorkflow.ts"

/** Where the newest release is read from. A test points it at a fake. */
export const RELEASES_URL = "https://api.github.com/repos/praveenjuge/aruvi/releases/latest"

const Release = Schema.Struct({ tag_name: Schema.String, html_url: Schema.String })
const Stored = Schema.fromJsonString(Schema.Struct({ version: Schema.String, url: Schema.String, checkedAt: Schema.Finite }))

const KEY = "latest_release"
const DAY = 24 * 60 * 60 * 1000

/** `1.2.10` is newer than `1.2.9`. A version that isn't numbers, such as `dev`, is never older. */
export const isNewer = (latest: string, current: string) => {
  const parse = (version: string) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number)
  const a = parse(latest)
  const b = parse(current)
  if (a === undefined || b === undefined) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!
  return false
}

const stored = (sql: SqlClient.SqlClient) =>
  sql<{ value: string }>`SELECT value FROM instance_settings WHERE key = ${KEY}`.pipe(
    Effect.flatMap(([row]) => row === undefined ? Effect.undefined : Schema.decodeEffect(Stored)(row.value)),
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Asks GitHub for the newest release, at most once a day, when the admin
 * turned the check on. The request carries no cookie and nothing about this
 * Aruvi or anyone on it.
 */
export const checkForUpdate = (url: string = RELEASES_URL) =>
  Effect.gen(function*() {
    const settings = yield* (yield* InstanceSettings).get
    if (!settings.updateCheck) return
    const sql = yield* SqlClient.SqlClient
    const now = yield* Clock.currentTimeMillis
    const last = yield* stored(sql)
    if (last !== undefined && now - last.checkedAt < DAY) return
    const release = yield* HttpClient.get(url, { headers: { accept: "application/vnd.github+json", "user-agent": "Aruvi" } }).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Release)),
      Effect.timeout("20 seconds"),
      Effect.provide(FetchHttpClient.layer)
    )
    const value = JSON.stringify({ version: release.tag_name.replace(/^v/, ""), url: release.html_url, checkedAt: now })
    yield* sql`
      INSERT INTO instance_settings (key, value) VALUES (${KEY}, ${value})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value
    `
  })

/** Whether this copy takes new releases by itself, and the page on GitHub to change that or to update now. */
export const automaticUpdates = Hosting.pipe(
  Effect.map((hosting) => hosting.source === null ? null : { on: hosting.source.updates, url: updatesPage(hosting.source) })
)

/** The newer release to tell the admin about, when the check is on and found one. */
export const availableUpdate = Effect.gen(function*() {
  const settings = yield* (yield* InstanceSettings).get
  if (!settings.updateCheck) return null
  const last = yield* stored(yield* SqlClient.SqlClient)
  const { version } = yield* AppConfig
  return last !== undefined && isNewer(last.version, version) ? { version: last.version, url: last.url } : null
})
