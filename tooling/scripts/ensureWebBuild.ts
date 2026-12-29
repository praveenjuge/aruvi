import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"

/** The Worker serves the web build, so its tests make one first when there's none yet. */
export default () => {
  const web = join(import.meta.dirname, "../../apps/web")
  if (!existsSync(join(web, "dist/index.html"))) execFileSync("node", [join(web, "scripts/build.ts")], { stdio: "inherit" })
}
