import { sha256 } from "@aruvi/core/ai/AiWork"
import { lastBackupAt } from "@aruvi/core/ops/Backups"
import { AppConfig } from "@aruvi/core/AppConfig"
import { Config, Effect, Layer, Option, Redacted } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { SqlClient } from "effect/sql"

/** The token Prometheus sends as a Bearer header. Without one, `/metrics` doesn't exist. */
const metricsToken = Config.Redacted("ARUVI_METRICS_TOKEN").pipe(Config.option)

const line = (name: string, help: string, type: "gauge" | "counter", samples: ReadonlyArray<readonly [Record<string, string>, number]>) =>
  [
    `# HELP ${name} ${help}`,
    `# TYPE ${name} ${type}`,
    ...samples.map(([labels, value]) => {
      const keys = Object.entries(labels)
      return `${name}${keys.length === 0 ? "" : `{${keys.map(([k, v]) => `${k}="${v.replace(/["\\\n]/g, "_")}"`).join(",")}}`} ${value}`
    })
  ].join("\n")

/**
 * Prometheus metrics at `/metrics` when `ARUVI_METRICS_TOKEN` is set: counts
 * for the whole instance, never anything from anyone's library. Nothing is
 * sent anywhere; Prometheus asks for them.
 */
export const MetricsRoute = Layer.unwrap(Effect.gen(function*() {
  const token = yield* metricsToken
  if (Option.isNone(token)) return Layer.empty
  // Hashes are compared, so the time a wrong guess takes says nothing about the token.
  const expected = yield* sha256(`Bearer ${Redacted.value(token.value)}`)
  const config = yield* AppConfig
  return HttpRouter.add(
    "GET",
    "/metrics",
    Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      if ((yield* sha256(request.headers["authorization"] ?? "")) !== expected) {
        return HttpServerResponse.text("Unauthorized", { status: 401, headers: { "www-authenticate": "Bearer" } })
      }
      const sql = yield* SqlClient.SqlClient
      const [users] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM user`
      const items = yield* sql<{ state: string; n: number }>`SELECT state, COUNT(*) AS n FROM items GROUP BY state`
      const jobs = yield* sql<{ queue_name: string; state: string; n: number }>`
        SELECT queue_name, state, COUNT(*) AS n FROM effect_queue WHERE state != 'completed' GROUP BY queue_name, state
      `
      const [size] = yield* sql<{ n: number }>`SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()`
      const backup = yield* Effect.provideService(lastBackupAt, AppConfig, config)
      const now = Date.now()
      const body = [
        line("aruvi_info", "This Aruvi's version.", "gauge", [[{ version: config.version }, 1]]),
        line("aruvi_users", "Accounts on this Aruvi.", "gauge", [[{}, users?.n ?? 0]]),
        line("aruvi_items", "Items by state, across every library.", "gauge", items.map((row) => [{ state: row.state }, row.n] as const)),
        line("aruvi_jobs", "Background jobs waiting or failed, by queue.", "gauge", jobs.map((row) => [{ queue: row.queue_name, state: row.state }, row.n] as const)),
        line("aruvi_database_bytes", "Size of the SQLite database.", "gauge", [[{}, size?.n ?? 0]]),
        line("aruvi_last_backup_age_seconds", "Seconds since the newest daily backup, or -1 when there's none.", "gauge", [[{}, backup === null ? -1 : Math.round((now - backup) / 1000)]])
      ].join("\n")
      return HttpServerResponse.text(`${body}\n`, { contentType: "text/plain; version=0.0.4", headers: { "cache-control": "no-store" } })
    }).pipe(Effect.orDie)
  )
}))
