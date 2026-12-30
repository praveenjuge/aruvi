import { createHash } from "node:crypto"
import { appendFile, cp, mkdir, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { gzipSync } from "node:zlib"
import { build, type Plugin, runnerImport } from "vite"
import type { Saved } from "../src/Library.ts"
import { demo, standIns } from "./vite.ts"

/**
 * Builds the demo, and with `--into <site>` adds it to a built docs site: the
 * page as `demo.html`, what it loads in `demo-files`, and a rule that answers
 * any address under `/demo/` with the page, and the library's own address for
 * a picture with the picture. `--without-welcome` leaves out the note about
 * the demo, for pictures of the app.
 */
const out = join(demo, "dist")
const { into, "without-welcome": withoutWelcome } = parseArgs({ options: { into: { type: "string" }, "without-welcome": { type: "boolean" } } }).values
const site = into === undefined ? undefined : resolve(into)

process.chdir(demo)
const { module } = await runnerImport<{ seedLibrary: (options: { readonly welcome: boolean }) => Promise<Saved & { readonly files: ReadonlyMap<string, Uint8Array> }> }>(join(demo, "scripts/seed.ts"), { root: demo, configFile: false, plugins: [standIns] })
const saved = await module.seedLibrary({ welcome: withoutWelcome !== true })

const SAMPLE = "virtual:sample-library"
const sampleLibrary: Plugin = {
  name: "aruvi-demo-sample-library",
  resolveId: (id) => id === SAMPLE ? `\0${SAMPLE}` : undefined,
  load(id) {
    if (id !== `\0${SAMPLE}`) return
    // Cloudflare only compresses the kinds of file it knows.
    const file = this.emitFile({ type: "asset", name: "library.bin", source: gzipSync(saved.bytes) })
    return `export const url = import.meta.ROLLUP_FILE_URL_${file}; export const at = ${saved.at}`
  }
}

/** The page may only talk to its own site: a demo that promises to send nothing anywhere should be unable to. */
const lockDown: Plugin = {
  name: "aruvi-demo-csp",
  transformIndexHtml: {
    order: "post",
    handler: (html) => {
      const inline = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), ([, code]) => `'sha256-${createHash("sha256").update(code!).digest("base64")}'`)
      const policy = [
        "default-src 'self'",
        `script-src 'self' 'wasm-unsafe-eval' ${inline.join(" ")}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'"
      ].join("; ")
      return html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${policy}" />`)
    }
  }
}

await build({
  root: join(demo, "src"),
  configFile: false,
  publicDir: join(demo, "sample/public"),
  logLevel: "warn",
  plugins: [standIns, sampleLibrary, lockDown],
  define: { "process.env.NODE_ENV": JSON.stringify("production"), "import.meta.env.DEV": "false" },
  build: {
    outDir: out,
    emptyOutDir: true,
    assetsDir: "demo-files",
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 3000,
    rolldownOptions: { input: join(demo, "src/demo.html") }
  }
})

await mkdir(join(out, "demo-files/saved"))
for (const [name, bytes] of saved.files) await writeFile(join(out, "demo-files/saved", name), bytes)

if (site !== undefined) {
  await cp(out, site, { recursive: true })
  await appendFile(join(site, "_redirects"), "\n/demo/* /demo 200\n/api/v1/files/* /demo-files/saved/:splat.webp 200\n")
}
console.log("demo: built")
process.exit(0)
