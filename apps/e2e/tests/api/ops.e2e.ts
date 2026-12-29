import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { adminEmail, signUp, startAruvi, terminal } from "../../support/aruvi.ts"
import { api, describe, expect, test, serverTest } from "../../support/test.ts"

describe("running an Aruvi", () => {
  serverTest("/metrics answers Prometheus only with its token", api, async () => {
    const aruvi = await startAruvi({ ARUVI_METRICS_TOKEN: "test-metrics-token" })
    try {
      const admin = await signUp(aruvi.origin, adminEmail)
      await admin.json("/api/v1/items/links", { method: "POST", body: { url: "http://127.0.0.1:9/metrics-page" } })

      expect((await fetch(`${aruvi.origin}/metrics`)).status).toBe(401)
      expect((await fetch(`${aruvi.origin}/metrics`, { headers: { authorization: "Bearer wrong" } })).status).toBe(401)
      // A signed-in person isn't Prometheus.
      expect((await admin.fetch("/metrics")).status).toBe(401)

      const response = await fetch(`${aruvi.origin}/metrics`, { headers: { authorization: "Bearer test-metrics-token" } })
      expect(response.status).toBe(200)
      expect(response.headers.get("content-type")).toContain("text/plain")
      const body = await response.text()
      expect(body).toContain("aruvi_users 1")
      expect(body).toMatch(/aruvi_items\{state="active"\} 1/)
      expect(body).toMatch(/aruvi_database_bytes \d+/)
      expect(body).not.toContain("metrics-page")
    } finally {
      await aruvi.stop()
    }
  })

  test("without a metrics token there's no /metrics", api, async ({ app }) => {
    const response = await fetch(`${app.baseUrl}/metrics`, { headers: { authorization: "Bearer anything" } })
    expect(await response.text()).not.toContain("aruvi_users")
  })

  test("the update check is off until the admin turns it on", api, async ({ fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    const settings = await admin.json("/api/v1/admin/settings")
    expect(settings.body).toMatchObject({ updateCheck: false, update: null })
    const off = await admin.json("/api/v1/admin/settings", { method: "PATCH", body: { updateCheck: false } })
    expect(off.body).toMatchObject({ updateCheck: false, update: null })
  })

  serverTest("aruvi backup copies the database while the server runs", api, async () => {
    const aruvi = await startAruvi()
    const shell = terminal()
    try {
      const admin = await signUp(aruvi.origin, adminEmail)
      await admin.json("/api/v1/items/links", { method: "POST", body: { url: "http://127.0.0.1:9/kept" } })
      const target = NodePath.join(shell.config, "copy.db")
      const env = { ARUVI_DATA_DIR: aruvi.dataDir }
      const result = await shell.run(["backup", target], { env })
      expect(result.status, result.stderr).toBe(0)
      expect(result.stdout).toContain(`Backed up the database to ${target}.`)
      expect(NodeFs.statSync(target).mode & 0o777).toBe(0o600)
      expect(NodeFs.readFileSync(target).subarray(0, 15).toString()).toBe("SQLite format 3")

      const again = await shell.run(["backup", target], { env })
      expect(again.status).not.toBe(0)
      expect(again.stderr).toContain("already exists")
    } finally {
      shell.remove()
      await aruvi.stop()
    }
  })
})
