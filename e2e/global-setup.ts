/** Builds the web app once for every worker's server, unless the tests run against a compiled binary. */
import { execFileSync } from "node:child_process"
import * as NodePath from "node:path"

export default () => {
  if (process.env.ARUVI_E2E_BINARY !== undefined) return
  execFileSync("bun", ["run", "apps/web/build.ts"], { cwd: NodePath.resolve(import.meta.dirname, ".."), stdio: "inherit" })
}
