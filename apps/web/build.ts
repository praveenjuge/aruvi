import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { strings } from "./src/strings.ts"

/**
 * Bundles the web app into `apps/web/dist`. Pass `--watch` to rebuild on change,
 * and `--dev` for an unminified build with the Effect UI devtools, which goes in
 * `apps/web/dist-dev` so a production build never replaces it under `bun run dev`.
 */
const root = import.meta.dir
const dev = process.argv.includes("--dev")
const outdir = NodePath.join(root, dev ? "dist-dev" : "dist")

const icons = [
  { file: "icon-192.png", sizes: "192x192", purpose: "any" },
  { file: "icon-512.png", sizes: "512x512", purpose: "any" },
  { file: "icon-maskable-512.png", sizes: "512x512", purpose: "maskable" }
]

/**
 * Writes the web app manifest, which makes Aruvi installable and puts it in
 * the phone's share sheet. Its icons are copied under hashed names like the
 * bundle's other assets; the manifest itself keeps a fixed name. The bundler
 * resolves every link in `index.html`, so the link to the manifest is added here.
 */
const writeManifest = () => {
  const iconEntries = icons.map(({ file, sizes, purpose }) => {
    const bytes = NodeFs.readFileSync(NodePath.join(root, "src/icons", file))
    const hash = Bun.hash(bytes).toString(36).slice(0, 8)
    const name = `assets/${NodePath.basename(file, ".png")}-${hash}.png`
    NodeFs.writeFileSync(NodePath.join(outdir, name), bytes)
    return { src: `/${name}`, sizes, type: "image/png", purpose }
  })
  const manifest = {
    id: "/",
    name: strings.appName,
    short_name: strings.appName,
    description: strings.appDescription,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#fbfbfa",
    theme_color: "#fbfbfa",
    icons: iconEntries,
    share_target: { action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } }
  }
  NodeFs.writeFileSync(NodePath.join(outdir, "manifest.webmanifest"), `${JSON.stringify(manifest, null, 2)}\n`)
  const page = NodePath.join(outdir, "index.html")
  const html = NodeFs.readFileSync(page, "utf8")
  NodeFs.writeFileSync(page, html.replace("</head>", `<link rel="manifest" href="/manifest.webmanifest" /></head>`))
}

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
  writeManifest()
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
