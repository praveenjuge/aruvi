import * as NodeFs from "node:fs"
import * as NodePath from "node:path"

/**
 * Bundles the web app into `apps/web/dist`. Pass `--watch` to rebuild on change,
 * and `--dev` for an unminified build with the Effect UI devtools, which goes in
 * `apps/web/dist-dev` so a production build never replaces it under `bun run dev`.
 */
const root = import.meta.dir
const dev = process.argv.includes("--dev")
const outdir = NodePath.join(root, dev ? "dist-dev" : "dist")

const build = async () => {
  NodeFs.rmSync(outdir, { recursive: true, force: true })
  const result = await Bun.build({
    entrypoints: [NodePath.join(root, "src/index.html")],
    outdir,
    publicPath: "/",
    minify: !dev,
    sourcemap: "linked",
    naming: { entry: "[name].[ext]", chunk: "assets/[name]-[hash].[ext]", asset: "assets/[name]-[hash].[ext]" },
    define: {
      "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production"),
      "import.meta.env.DEV": JSON.stringify(dev)
    }
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    return false
  }
  console.log(`web: built ${result.outputs.length} files`)
  return true
}

const ok = await build()
if (process.argv.includes("--watch")) {
  let timer: ReturnType<typeof setTimeout> | undefined
  NodeFs.watch(NodePath.join(root, "src"), { recursive: true }, () => {
    clearTimeout(timer)
    timer = setTimeout(() => void build(), 80)
  })
} else if (!ok) {
  process.exit(1)
}
