import { test as base, expect, type Page } from "@playwright/test"
import { spawn } from "node:child_process"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"

export { expect }

export const password = "test-password-123"

let counter = 0
/** A unique email so tests can create their own accounts. */
export const uniqueEmail = (label: string) => `${label}-${Date.now()}-${++counter}@aruvi.test`

/**
 * The test server trusts loopback as a proxy, so a forwarded address makes
 * each test look like its own visitor to the rate limiter.
 */
const visitorIp = () => `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`

export const signUp = async (page: Page, email: string, name = "Test Person") => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": visitorIp() })
  await page.goto("/signup")
  await page.getByLabel("Name").fill(name)
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Create account" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
}

export const root = NodePath.resolve(import.meta.dirname, "..")

/** How to run `aruvi`: the compiled binary in `ARUVI_E2E_BINARY`, else the CLI from source. */
export const aruviCommand = (...args: Array<string>): [string, Array<string>] => {
  const binary = process.env.ARUVI_E2E_BINARY
  return binary === undefined ? ["bun", ["apps/cli/src/main.ts", ...args]] : [NodePath.resolve(root, binary), args]
}

/**
 * Each worker runs its own Aruvi on a fresh data directory, so test files run
 * in parallel. Set `ARUVI_E2E_BINARY` to test a compiled binary instead of the source.
 * The first account is the admin; `admin: false` leaves the instance on its first run.
 */
export const test = base.extend<object, { admin: boolean; aruvi: string }>({
  admin: [true, { scope: "worker", option: true }],
  aruvi: [async ({ admin }, use, workerInfo) => {
    // workerIndex is new for every worker process, so a restarted worker never finds an old server on its port.
    const port = 4110 + workerInfo.workerIndex
    const origin = `http://localhost:${port}`
    const dataDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-e2e-"))
    const [command, args] = aruviCommand("serve")
    const server = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ARUVI_DATA_DIR: dataDir, PORT: String(port), ARUVI_PUBLIC_URL: origin },
      stdio: ["ignore", "ignore", "inherit"]
    })
    for (let tries = 0; !(await fetch(`${origin}/health`).then((r) => r.ok, () => false)); tries++) {
      if (tries > 300 || server.exitCode !== null) throw new Error(`Aruvi didn't start on ${origin}`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    if (admin) {
      const response = await fetch(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin, "x-forwarded-for": "198.18.255.1" },
        body: JSON.stringify({ email: "admin@aruvi.test", password, name: "Admin" })
      })
      if (!response.ok) throw new Error(`Creating the admin failed: ${response.status} ${await response.text()}`)
    }
    await use(origin)
    server.kill()
    await new Promise((resolve) => server.once("exit", resolve))
    NodeFs.rmSync(dataDir, { recursive: true, force: true })
  }, { scope: "worker" }],
  baseURL: async ({ aruvi }, use) => use(aruvi)
})
