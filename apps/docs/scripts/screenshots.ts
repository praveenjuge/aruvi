/**
 * Takes the README screenshots from the real app: starts Aruvi on a fresh
 * data directory, fills a small library, and saves WebP images to apps/docs/public/screenshots.
 *
 *   pnpm --dir apps/docs screenshots
 */
import * as NodePath from "node:path"
import { out, withSampleLibrary } from "./library.ts"

await withSampleLibrary({ port: 4190, width: 1360, height: 860, scale: 2 }, async ({ origin, page }) => {
  const shot = (name: string) => page.screenshot({ path: NodePath.join(out, `${name}.webp`), type: "webp", quality: 85 })

  await page.goto(origin)
  await page.getByText("Dosa batter").first().waitFor()
  await page.waitForTimeout(800)
  await shot("library")

  await page.keyboard.press("ControlOrMeta+k")
  await page.getByRole("dialog").waitFor()
  await page.keyboard.type("design")
  await page.waitForTimeout(600)
  await shot("command-palette")
  await page.keyboard.press("Escape")

  await page.getByRole("link", { name: "Dosa batter" }).first().click()
  await page.getByRole("heading", { level: 1, name: "Dosa batter" }).waitFor()
  await page.waitForTimeout(500)
  await shot("note")

  await page.emulateMedia({ colorScheme: "dark" })
  await page.goto(origin)
  await page.getByText("Dosa batter").first().waitFor()
  await page.waitForTimeout(800)
  await shot("library-dark")

  await page.goto(`${origin}/activity`)
  await page.waitForTimeout(800)
  await shot("activity-dark")
  console.log(`Saved screenshots to ${out}`)
})
