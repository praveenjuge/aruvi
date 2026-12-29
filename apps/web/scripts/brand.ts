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
    html: `<div style="display:flex;align-items:center;justify-content:center;gap:56px;width:100%;height:100%;background:#ffffff;font:700 128px/1 system-ui,-apple-system,sans-serif;letter-spacing:-0.03em;color:#0a0a0a"><div style="width:180px;height:180px">${svg}</div>Aruvi</div>`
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
