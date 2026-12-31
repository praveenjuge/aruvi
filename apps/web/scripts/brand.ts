/**
 * Renders the PNG icons and the docs' copies of the logo from the logo,
 * src/favicon.svg. Run it after changing the logo.
 *
 *   pnpm --dir apps/web brand
 */
import { chromium } from "@playwright/test"
import { createHash } from "node:crypto"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { crc32 } from "node:zlib"

const root = NodePath.resolve(import.meta.dirname, "../../..")
const svg = NodeFs.readFileSync(NodePath.join(root, "apps/web/src/favicon.svg"), "utf8")
for (const copy of ["apps/docs/public/logo.svg", "apps/docs/public/favicon.svg"]) NodeFs.writeFileSync(NodePath.join(root, copy), svg)
/**
 * The logo in white on a green tile, for places that show an icon on any background. Launchers may cut the
 * full-bleed one to a circle four fifths as wide, which the bookmark fits inside.
 */
const tile = (radius: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="${radius}" fill="#2b7a3b"/><g transform="translate(3 3) scale(.625)">${
    svg.replace(/<\/?svg[^>]*>/g, "").replaceAll(/fill="#\w+"/g, 'fill="#fff"')
  }</g></svg>`
const rounded = tile(4)
const square = tile(0)

const banner = `<div style="display:grid;place-items:center;height:100%;background:#2b7a3b"><div style="width:200px;height:200px">${svg.replaceAll(/fill="#\w+"/g, 'fill="#fff"')}</div></div>`

const renders: Array<{ out: string; width: number; height: number; html: string; solid?: boolean }> = [
  { out: "apps/web/src/apple-touch-icon.png", width: 180, height: 180, html: square },
  // The installed web app's icons: rounded as drawn, and full-bleed for launchers that mask it to their own shape.
  { out: "apps/web/src/icons/icon-192.png", width: 192, height: 192, html: rounded },
  { out: "apps/web/src/icons/icon-512.png", width: 512, height: 512, html: rounded },
  { out: "apps/web/src/icons/icon-maskable-512.png", width: 512, height: 512, html: square },
  { out: "apps/docs/public/apple-touch-icon.png", width: 180, height: 180, html: square },
  // Google Play cuts the corners itself. It wants an alpha channel, which the browser leaves out of a wholly solid picture.
  { out: "apps/android/store/icon-512.png", width: 512, height: 512, html: `<div style="opacity:.997">${square}</div>` },
  { out: "apps/android/store/banner-1024x500.png", width: 1024, height: 500, html: banner, solid: true },
  ...[16, 32, 48, 128].map((size) => ({ out: `apps/extension/icons/icon-${size}.png`, width: size, height: size, html: svg }))
]

/** Writes which logo a PNG was drawn from into it, so a test can tell when one is out of date. */
const mark = (png: Buffer) => {
  const text = Buffer.from(`tEXtLogo\0${createHash("sha256").update(svg).digest("hex")}`, "latin1")
  const length = Buffer.alloc(4)
  length.writeUInt32BE(text.length - 4)
  const check = Buffer.alloc(4)
  check.writeUInt32BE(crc32(text))
  const header = 33 // the signature and the first chunk, whose size never changes
  return Buffer.concat([png.subarray(0, header), length, text, check, png.subarray(header)])
}

const executablePath = process.env.CHROMIUM_PATH
const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
for (const { out, width, height, html, solid = false } of renders) {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100%;height:100%}</style><div style="width:${width}px;height:${height}px">${html}</div>`)
  NodeFs.mkdirSync(NodePath.dirname(NodePath.join(root, out)), { recursive: true })
  NodeFs.writeFileSync(NodePath.join(root, out), mark(await page.screenshot({ omitBackground: !solid })))
  await page.close()
}
await browser.close()
console.log("Rendered", renders.map((r) => r.out).join(", "))
