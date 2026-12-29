import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

/** The Worker serves the web build, so its tests make one when there's none yet. */
export default () => {
  const web = fileURLToPath(new URL("../../web", import.meta.url))
  if (!existsSync(`${web}/dist/index.html`)) execFileSync("node", [`${web}/scripts/build.ts`], { stdio: "inherit" })
}
