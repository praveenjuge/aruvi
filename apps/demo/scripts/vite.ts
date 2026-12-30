import { join, resolve } from "node:path"
import type { Plugin } from "vite"

export const demo = resolve(import.meta.dirname, "..")
const root = resolve(demo, "../..")

/** The parts of the server the demo leaves out, and what stands in for each. */
const replaced = new Map([
  ["packages/core/src/extract/Extract.ts", "Extract.ts"],
  ["packages/core/src/extract/Sites.ts", "Sites.ts"],
  ["packages/core/src/extract/Pdf.ts", "Pdf.ts"],
  ["packages/core/src/snapshot/Archive.ts", "Archive.ts"],
  ["apps/worker/src/server/mcp/Mcp.ts", "Mcp.ts"]
].map(([from, to]) => [join(root, from!), join(demo, "src/readers", to!)]))

export const standIns: Plugin = {
  name: "aruvi-demo-stand-ins",
  enforce: "pre",
  async resolveId(source, importer, options) {
    const found = await this.resolve(source, importer, { ...options, skipSelf: true })
    const instead = found === null ? undefined : replaced.get(found.id)
    return instead ?? found
  }
}
