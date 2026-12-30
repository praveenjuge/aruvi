/**
 * Renders the PNG icons, the docs' copies of the logo and the social preview
 * from the logo, src/favicon.svg. Run it after changing the logo.
 *
 *   pnpm --dir apps/web brand
 */
import { chromium } from "@playwright/test"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"

const root = NodePath.resolve(import.meta.dirname, "../../..")
const svg = NodeFs.readFileSync(NodePath.join(root, "apps/web/src/favicon.svg"), "utf8")
// The docs serve the same logo as their logo and favicon.
for (const copy of ["apps/docs/public/logo.svg", "apps/docs/public/favicon.svg"]) NodeFs.writeFileSync(NodePath.join(root, copy), svg)
// A full-bleed square for platforms that round the corners themselves.
const square = svg.replace(/rx="8"/, 'rx="0"')

// What a link to Aruvi's GitHub page shows: the promise beside the library, which runs off the edge.
// GitHub has no API for it, so upload a new one by hand under the repository's Settings › General.
const library = NodeFs.readFileSync(NodePath.join(root, "apps/docs/public/screenshots/library.webp")).toString("base64")
const preview = `<div style="position:relative;overflow:hidden;width:100%;height:100%;background:#fafafa;font-family:Inter,system-ui,-apple-system,sans-serif;color:#0a0a0a">
  <div style="position:absolute;left:72px;top:0;width:470px;height:100%;display:flex;flex-direction:column;justify-content:center">
    <div style="display:flex;align-items:center;gap:20px;font-size:44px;font-weight:700;letter-spacing:-0.03em"><div style="width:68px;height:68px">${svg}</div>Aruvi</div>
    <div style="margin-top:36px;font-size:54px;line-height:1.1;text-wrap:balance;font-weight:700;letter-spacing:-0.035em">Bookmarks you share with your AI agents</div>
    <div style="margin-top:28px;font-size:25px;line-height:1.4;color:#525252">Self-hosted on your own Cloudflare account. Free and open source.</div>
  </div>
  <div style="position:absolute;left:600px;top:72px;width:1100px;border:1px solid #d4d4d4;border-radius:14px;overflow:hidden"><img style="display:block;width:100%" src="data:image/webp;base64,${library}"></div>
</div>`

const renders: Array<{ out: string; width: number; height: number; html: string }> = [
  { out: "apps/web/src/apple-touch-icon.png", width: 180, height: 180, html: square },
  // The installed web app's icons: rounded as drawn, and full-bleed for launchers that mask it to their own shape.
  { out: "apps/web/src/icons/icon-192.png", width: 192, height: 192, html: svg },
  { out: "apps/web/src/icons/icon-512.png", width: 512, height: 512, html: svg },
  { out: "apps/web/src/icons/icon-maskable-512.png", width: 512, height: 512, html: square },
  { out: "apps/docs/public/apple-touch-icon.png", width: 180, height: 180, html: square },
  // The browser extension's toolbar and store icons.
  ...[16, 32, 48, 128].map((size) => ({ out: `apps/extension/icons/icon-${size}.png`, width: size, height: size, html: svg })),
  {
    out: "apps/docs/public/social-preview.png",
    width: 1280,
    height: 640,
    html: preview
  }
]

const browser = await chromium.launch()
for (const { out, width, height, html } of renders) {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100%;height:100%}</style><div style="width:${width}px;height:${height}px">${html}</div>`)
  NodeFs.mkdirSync(NodePath.dirname(NodePath.join(root, out)), { recursive: true })
  await page.screenshot({ path: NodePath.join(root, out), omitBackground: true })
  await page.close()
}
await browser.close()
console.log("Rendered", renders.map((r) => r.out).join(", "))
