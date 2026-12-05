import { spawnSync } from "node:child_process"
import { aruviCommand, expect, root, test } from "./helpers.ts"

test("/health and `aruvi health`, which Docker's HEALTHCHECK runs, see the server", async ({ aruvi, request }) => {
  const response = await request.get("/health")
  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ status: "ok" })

  const check = (port: string) => {
    const [command, args] = aruviCommand("health")
    return spawnSync(command, args, { cwd: root, env: { ...process.env, PORT: port }, encoding: "utf8" })
  }
  const healthy = check(new URL(aruvi).port)
  expect(healthy.stdout.trim()).toBe("Aruvi is healthy.")
  expect(healthy.status).toBe(0)

  // Nothing listens on port 1.
  const down = check("1")
  expect(down.status).toBe(1)
  expect(down.stderr).toContain("Aruvi isn't answering at http://localhost:1/health.")
})
