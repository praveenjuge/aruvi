import type { Browser } from "@e2e-dev/web"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { describe, expect, test, web } from "../../support/test.ts"

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8")

const check = async (browser: Browser, label: string) => {
  await expect.poll(() => browser.evaluate(() => document.getAnimations().every((animation) => animation.playState !== "running"))).toBe(true)
  const problems = await browser.evaluate(async () => {
    const results = await (window as any).axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }
    })
    return results.violations.map((violation: any) =>
      `${violation.id} (${violation.impact}) ${violation.help}\n` +
      violation.nodes.slice(0, 5).map((node: any) => `    ${node.target.join(" ")}: ${node.failureSummary?.split("\n").slice(1, 3).join(" ")}`).join("\n")
    ) as Array<string>
  })
  expect(problems, `${label}:\n${problems.join("\n")}`).toEqual([])
}

describe("accessibility", () => {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`pages meet WCAG 2.2 AA in the ${colorScheme} theme`, web, async ({ app, screen, browser, admin }) => {
      await browser.emulateMedia({ colorScheme, reducedMotion: "reduce" })
      await browser.addInitScript(axeSource)

      for (const path of ["/login", "/signup", "/password"]) {
        await app.open(path)
        await expect(screen.getByRole("heading", { level: 1 })).toBeVisible()
        await check(browser, path)
      }

      await browser.setCookies(admin.cookies.map((cookie) => ({ ...cookie, url: admin.origin })))
      const { body } = await admin.json("/api/v1/items/notes", {
        method: "POST",
        body: { note: "# Trip notes\n\nTrain at 6. Bring a **raincoat**.\n\n- tickets\n- water", tags: ["travel"] }
      })

      await app.open("/")
      await expect(screen.getByText("Trip notes").first()).toBeVisible()
      await check(browser, "library grid")
      await screen.getByRole("button", { name: "View", exact: true }).click()
      await check(browser, "library, with its menu open")
      await screen.getByRole("menuitemradio", { name: "List" }).click()
      await browser.keyboard.press("Escape")
      await check(browser, "library list")
      await browser.keyboard.press("ControlOrMeta+k")
      await expect(screen.getByRole("dialog")).toBeVisible()
      await check(browser, "command palette")
      await browser.keyboard.press("Escape")

      await app.open(`/items/${body.item.id}`)
      await expect(screen.getByRole("heading", { level: 1 })).toBeVisible()
      await check(browser, "item")
      await screen.getByRole("button", { name: "More" }).click()
      await expect(screen.getByRole("menu")).toBeVisible()
      await check(browser, "item, with its menu open")
      await browser.keyboard.press("Escape")
      await screen.getByRole("combobox", { name: "Folder" }).click()
      await check(browser, "item, picking a folder")
      await browser.keyboard.press("Escape")
      await browser.setViewport({ width: 390, height: 844 })
      await screen.getByRole("button", { name: "Show details" }).click()
      await expect(screen.getByRole("dialog", { name: "Details" })).toBeVisible()
      await check(browser, "item, with its details open on a phone")
      await browser.keyboard.press("Escape")
      await browser.setViewport({ width: 1280, height: 720 })
      for (const path of ["/add", "/later", "/archive", "/trash", "/settings", "/settings/connections", "/settings/automation", "/folders", "/tags", "/settings/data", "/settings/activity", "/settings/people", "/settings/system", "/device", "/nowhere"]) {
        await app.open(path)
        await expect(screen.getByRole("heading", { level: 1 })).toBeVisible()
        await check(browser, path)
      }
      await app.open("/settings/connections")
      await screen.getByRole("button", { name: "Connect", exact: true }).click()
      await expect(screen.getByRole("dialog", { name: "What do you want to connect?" })).toBeVisible()
      await check(browser, "choosing what to connect")
      await browser.keyboard.press("Escape")
      await app.open("/consent")
      await expect(screen.getByRole("alert")).toBeVisible()
      await check(browser, "/consent")
    })
  }
})
