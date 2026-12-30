import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { out, publicDir, settled, withSampleLibrary } from "./library.ts"

await withSampleLibrary({ width: 1360, height: 860, scale: 2 }, async ({ browser, page, open }) => {
  const shot = (name: string) => page.screenshot({ path: NodePath.join(out, `${name}.webp`), type: "webp", quality: 75 })

  await open()
  const library = await shot("library")

  await page.getByRole("link", { name: "The Book of Tea" }).first().click()
  await page.locator("mark").first().waitFor()
  await settled(page)
  await shot("page")

  await page.emulateMedia({ colorScheme: "dark" })
  await open()
  await shot("library-dark")

  await open("/settings/activity")
  await page.getByRole("radio", { name: "Agents" }).or(page.getByRole("button", { name: "Agents" })).or(page.getByRole("link", { name: "Agents" })).first().click()
  await settled(page)
  await shot("activity-dark")

  // What a link to Aruvi's GitHub page shows: the promise beside the library, which runs off the edge.
  // GitHub has no API for it, so upload a new one by hand in the repository's general settings.
  const svg = NodeFs.readFileSync(NodePath.join(publicDir, "logo.svg"), "utf8")
  const preview = await browser.newPage({ viewport: { width: 1280, height: 640 } })
  await preview.setContent(`<style>*{margin:0}body{height:640px}svg{display:block;width:100%;height:100%}</style><div style="position:relative;overflow:hidden;width:100%;height:100%;background:#fafafa;font-family:Inter,system-ui,-apple-system,sans-serif;color:#0a0a0a">
  <div style="position:absolute;left:72px;top:0;width:470px;height:100%;display:flex;flex-direction:column;justify-content:center">
    <div style="display:flex;align-items:center;gap:20px;font-size:44px;font-weight:700;letter-spacing:-0.03em"><div style="width:68px;height:68px;margin-inline:-8px">${svg}</div>Aruvi</div>
    <div style="margin-top:36px;font-size:54px;line-height:1.1;text-wrap:balance;font-weight:700;letter-spacing:-0.035em">Bookmarks you share with your AI agents</div>
    <div style="margin-top:28px;font-size:25px;line-height:1.4;color:#525252">Self-hosted on your own Cloudflare account. Free and open source.</div>
  </div>
  <div style="position:absolute;left:600px;top:72px;width:1100px;border:1px solid #d4d4d4;border-radius:14px;overflow:hidden"><img style="display:block;width:100%" src="data:image/webp;base64,${library.toString("base64")}"></div>
</div>`)
  await settled(preview)
  await preview.screenshot({ path: NodePath.join(publicDir, "social-preview.png") })
  console.log(`Saved the pictures to ${out}`)
})
