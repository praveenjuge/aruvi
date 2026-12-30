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
// A full-bleed square for platforms that round the corners themselves.
const square = svg.replace(/rx="8"/, 'rx="0"')
// A launcher may cut its icon to a circle four fifths as wide, so the bookmark's corners come in to fit.
const maskable = square.replace("<g>", '<g transform="translate(16 16) scale(.86) translate(-16 -16)">')

const renders: Array<{ out: string; width: number; height: number; html: string }> = [
  { out: "apps/web/src/apple-touch-icon.png", width: 180, height: 180, html: square },
  // The installed web app's icons: rounded as drawn, and full-bleed for launchers that mask it to their own shape.
  { out: "apps/web/src/icons/icon-192.png", width: 192, height: 192, html: svg },
  { out: "apps/web/src/icons/icon-512.png", width: 512, height: 512, html: svg },
  { out: "apps/web/src/icons/icon-maskable-512.png", width: 512, height: 512, html: maskable },
  { out: "apps/docs/public/apple-touch-icon.png", width: 180, height: 180, html: square },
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
for (const { out, width, height, html } of renders) {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100%;height:100%}</style><div style="width:${width}px;height:${height}px">${html}</div>`)
  NodeFs.mkdirSync(NodePath.dirname(NodePath.join(root, out)), { recursive: true })
  NodeFs.writeFileSync(NodePath.join(root, out), mark(await page.screenshot({ omitBackground: true })))
  await page.close()
}
await browser.close()
console.log("Rendered", renders.map((r) => r.out).join(", "))
