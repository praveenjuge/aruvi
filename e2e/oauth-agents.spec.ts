import { expect, test } from "@playwright/test"
import { signUp, uniqueEmail } from "./helpers.ts"

test("a script signs in with the device flow and shows up as a connected agent", async ({ page, request }) => {
  await signUp(page, uniqueEmail("device"))
  const code = await request.post("/api/auth/device/code", {
    form: { client_id: "aruvi-cli", scope: "openid offline_access", resource: `${new URL(page.url()).origin}/api/v1` }
  })
  expect(code.ok()).toBe(true)
  const { device_code, user_code, verification_uri_complete } = await code.json()

  await page.goto(verification_uri_complete)
  await expect(page.getByRole("heading", { name: "Connect Aruvi CLI?" })).toBeVisible()
  await expect(page.locator(".device-code")).toHaveText(user_code)
  await page.getByRole("button", { name: "Connect" }).click()
  await expect(page.getByRole("heading", { name: "Connected" })).toBeVisible()

  const token = await request.post("/api/auth/oauth2/token", {
    form: { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code, client_id: "aruvi-cli" }
  })
  const { access_token } = await token.json()
  const saved = await request.post("/api/v1/items/notes", {
    headers: { authorization: `Bearer ${access_token}` },
    data: { note: "Saved by a script" }
  })
  expect(saved.ok()).toBe(true)

  await page.goto("/settings")
  const agents = page.locator("section[aria-labelledby='agents-title']")
  await expect(agents).toContainText("Aruvi CLI")
  await agents.getByRole("button", { name: "Disconnect Aruvi CLI" }).click()
  await expect(agents).toContainText("No agents yet.")
  const after = await request.get("/api/v1/items", { headers: { authorization: `Bearer ${access_token}` } })
  expect(after.status()).toBe(401)
})
