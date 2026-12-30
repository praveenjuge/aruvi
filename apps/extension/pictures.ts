import { mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { chromium, type Page } from "@playwright/test"
import { eventually } from "../e2e/support/aruvi.ts"
import { connect, type TestChrome, withExtension } from "./running.ts"
import { strings as t } from "./src/strings.ts"

/** Takes the pictures the stores ask for, into `store/`, from the built extension. */
const web = join(import.meta.dirname, "../web/src")
const out = join(import.meta.dirname, "store")
mkdirSync(out, { recursive: true })
const logo = readFileSync(join(web, "favicon.svg"), "utf8")
// Hokusai's print is in the public domain.
const wave = `data:image/webp;base64,${readFileSync(join(import.meta.dirname, "../demo/sample/public/demo-files/pictures/great-wave.webp")).toString("base64")}`

const title = "Looking closely at The Great Wave"
const article = `<!doctype html><title>${title}</title><meta property="og:site_name" content="The Print Room"><style>
  body{margin:0;background:#fff;color:#1a1a1a;font:18px/1.65 Georgia,serif}article{width:560px;margin:0;padding:40px 56px}
  small{font:600 13px system-ui;color:#777}h1{font-size:40px;line-height:1.12;margin:10px 0 22px;letter-spacing:-.02em}img{width:100%;border-radius:4px}
</style><article><small>The Print Room</small><h1>${title}</h1><img src="${wave}"><p>Three boats, a mountain and one enormous wave. Hokusai was past seventy when he made the print, and he had been drawing water for most of his life.</p><p>Follow the claws of foam and they lead to Mount Fuji, small and still in the distance.</p></article>`

const popups: Record<string, string> = {}
const keep = async (name: string, popup: Page) => {
  popups[name] = `data:image/png;base64,${(await popup.locator("main").screenshot()).toString("base64")}`
}

await withExtension(article, async (running) => {
  const { background, openPopup, person } = running
  for (const name of ["Art/Prints", "Art/Architecture", "Reading"]) await person.json("/api/v1/folders", { method: "POST", body: { name } })
  await connect(running)
  // Gone, so the popup's own save is the first.
  const ids = await eventually(async () => {
    const { body: { items } } = await person.json("/api/v1/items")
    return items.length > 0 ? items.map((item: { id: string }) => item.id) : undefined
  })
  for (const step of ["trash", "delete-forever"]) await person.json(`/api/v1/items/${step}`, { method: "POST", body: { ids } })

  const popup = await openPopup()
  await popup.getByLabel(t.saved.folder).selectOption({ label: "Art / Prints" })
  await popup.getByLabel(t.saved.tags).fill("hokusai, japan")
  await popup.getByLabel(t.saved.tags).press("Enter")
  await popup.getByRole("listitem").nth(1).waitFor()
  await popup.getByLabel(t.saved.note, { exact: true }).fill("For the talk on drawing water")
  await popup.getByRole("button", { name: t.saved.saveNote }).click()
  await popup.getByText(t.saved.noteSaved).waitFor()
  // An address and a person like anyone's, in place of this test's.
  const tidy = () =>
    popup.evaluate(() => {
      const account = document.querySelector("footer span")
      if (account !== null) account.textContent = "me@example.com"
      for (const line of document.querySelectorAll(".popup-page .muted")) line.textContent = "The Print Room"
      document.querySelector<HTMLElement>(":focus")?.blur()
    })
  await tidy()
  await keep("saved", popup)

  await background.evaluate(async () => {
    const { bookmarks } = (globalThis as unknown as { chrome: TestChrome }).chrome
    for (let number = 1; number <= 48; number++) await bookmarks.create({ title: `Page ${number}`, url: `https://example.com/${number}` })
  })
  await popup.getByRole("button", { name: t.imports.button }).click()
  await popup.getByText(t.imports.title).waitFor()
  await tidy()
  await keep("imported", popup)

  await popup.getByRole("button", { name: t.account.disconnect }).click()
  await popup.getByLabel(t.connect.address).fill("aruvi.example.com")
  await tidy()
  await keep("connect", popup)
}, { deviceScaleFactor: 2 })

const frame = (heading: string, popup: string) => `<style>
  *{margin:0;box-sizing:border-box}body{width:1280px;height:800px;overflow:hidden;background:#ecf6ee;color:#0a0a0a;font-family:Inter,system-ui,sans-serif}
  h1{padding:44px 0 34px;text-align:center;font-size:40px;font-weight:700;letter-spacing:-.03em}
  .window{position:relative;width:1120px;height:700px;margin:auto;background:#fff;border:1px solid #cfe3d3;border-radius:14px 14px 0 0;overflow:hidden}
  .bar{display:flex;align-items:center;gap:8px;height:52px;padding:0 18px;border-bottom:1px solid #e8e8e8;background:#fafafa}
  .bar i{width:12px;height:12px;border-radius:50%;background:#d4d4d4}.bar p{flex:1;margin:0 18px;padding:6px 14px;border-radius:8px;background:#fff;border:1px solid #e8e8e8;font-size:14px;color:#525252}
  .bar svg{width:28px;height:28px}.page{width:1120px;display:block}
  .popup{position:absolute;right:14px;top:58px;width:400px;border:1px solid #d4d4d4;border-radius:12px;box-shadow:0 18px 50px #0003}
</style><h1>${heading}</h1><div class="window"><div class="bar"><i></i><i></i><i></i><p>theprintroom.example/great-wave</p>${logo}</div><img class="page" src="${page}"><img class="popup" src="${popup}"></div>`

const browser = await chromium.launch()
const reading = await browser.newPage({ viewport: { width: 1120, height: 650 }, deviceScaleFactor: 2 })
await reading.setContent(article)
const page = `data:image/png;base64,${(await reading.screenshot()).toString("base64")}`
const draw = async (name: string, width: number, height: number, html: string) => {
  const canvas = await browser.newPage({ viewport: { width, height } })
  await canvas.setContent(html)
  await canvas.screenshot({ path: join(out, `${name}.png`) })
}
await draw("1-save", 1280, 800, frame("Save any page in one click", popups.saved!))
await draw("2-connect", 1280, 800, frame("Connect to your own Aruvi", popups.connect!))
await draw("3-import", 1280, 800, frame("Bring your bookmarks along", popups.imported!))
await draw("promo-440x280", 440, 280, `<style>*{margin:0}body{display:grid;place-content:center;justify-items:center;gap:18px;height:280px;background:#ecf6ee;color:#0a0a0a;font-family:Inter,system-ui,sans-serif}svg{width:84px;height:84px}p{font-size:27px;font-weight:700;letter-spacing:-.03em}</style>${logo}<p>Save pages to your Aruvi</p>`)
await browser.close()
console.log("Saved the pictures to apps/extension/store")
