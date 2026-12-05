import AxeBuilder from "@axe-core/playwright"
import { type Page } from "@playwright/test"
import { expect, password, test } from "./helpers.ts"

/** Checks a page against WCAG 2.2 A and AA with axe. */
const check = async (page: Page, label: string) => {
  // Colors are checked as they end up, not halfway through a fade.
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"))
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  const problems = results.violations.map((violation) =>
    `${label}: ${violation.id} (${violation.impact}) ${violation.help}\n` +
    violation.nodes.slice(0, 5).map((node) => `    ${node.target.join(" ")}: ${node.failureSummary?.split("\n").slice(1, 3).join(" ")}`).join("\n")
  )
  expect(problems, problems.join("\n")).toEqual([])
}

for (const scheme of ["light", "dark"] as const) {
  test(`pages meet WCAG 2.2 AA in the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" })
    await page.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.9.${scheme === "light" ? 10 : 11}` })
    await page.goto("/login")
    await expect(page.getByRole("heading", { name: "Sign in to Aruvi" })).toBeVisible()
    await check(page, "sign in")
    await page.goto("/signup")
    await check(page, "sign up")

    await page.goto("/login")
    await page.getByLabel("Email").fill("admin@aruvi.test")
    await page.getByLabel("Password").fill(password)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    const origin = new URL(page.url()).origin
    const saved = await page.request.post("/api/v1/items/notes", {
      headers: { origin },
      data: { note: "# Trip notes\n\nTrain at 6. Bring a **raincoat**.\n\n- tickets\n- water", tags: ["travel"] }
    })
    const { item } = await saved.json()

    await page.goto("/")
    await expect(page.getByText("Trip notes").first()).toBeVisible()
    await check(page, "library grid")
    await page.getByRole("radio", { name: "List" }).or(page.getByRole("button", { name: "List", exact: true })).click()
    await check(page, "library list")
    await page.keyboard.press("ControlOrMeta+k")
    await expect(page.getByRole("dialog")).toBeVisible()
    await check(page, "command palette")
    await page.keyboard.press("Escape")

    await page.goto(`/items/${item.id}`)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await check(page, "item")
    for (const path of ["/activity", "/archive", "/trash", "/settings", "/admin", "/device", "/nowhere"]) {
      await page.goto(path)
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
      await check(page, path)
    }
  })
}
