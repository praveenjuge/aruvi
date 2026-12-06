import { adminEmail, password, signUp, uniqueEmail } from "../../support/aruvi.ts"
import { asNewVisitor, describe, expect, inBrowser, test, web } from "../../support/test.ts"

describe("signing in", () => {
  test("the first run creates the admin, who signs out and back in", web, async ({ app, screen, browser, fresh }) => {
    await app.open(`${fresh.origin}/`)
    await expect(screen.getByRole("heading", { name: "Create the admin account" })).toBeVisible()
    await screen.getByLabel("Email").fill(adminEmail)
    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Create account" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await screen.getByRole("link", { name: "Settings" }).click()
    await expect(screen.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Admin" })).toBeVisible()

    await screen.getByRole("button", { name: "Sign out" }).click()
    await expect(browser).toHaveURL(/\/login$/)
    await screen.getByLabel("Email").fill(adminEmail)
    await screen.getByLabel("Password").fill("not-the-password")
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("alert")).toContainText("Invalid email or password")

    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
  })

  test("the sign-up form says what each field needs, then creates the account", web, async ({ app, screen, browser }) => {
    await asNewVisitor(browser)
    await app.open("/")
    await expect(screen.getByRole("heading", { name: "Sign in to Aruvi" })).toBeVisible()
    await screen.getByRole("link", { name: "Create an account" }).click()
    await expect(browser).toHaveURL(/\/signup$/)
    await expect(screen.getByRole("heading", { name: "Create your account" })).toBeVisible()

    await screen.getByRole("button", { name: "Create account" }).click()
    await expect(screen.getByText("Enter your email")).toBeVisible()
    await expect(screen.getByText("Enter your password")).toBeVisible()

    await screen.getByLabel("Email").fill("not-an-email")
    await screen.getByLabel("Password").fill("123456789")
    await screen.getByRole("button", { name: "Create account" }).click()
    await expect(screen.getByText("That doesn't look like an email address")).toBeVisible()
    await expect(screen.getByText("Use at least 10 characters")).toBeVisible()

    await screen.getByLabel("Email").fill(` ${uniqueEmail("ada")} `)
    await screen.getByLabel("Password").fill("1234567890")
    await screen.getByRole("button", { name: "Create account" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await screen.getByRole("link", { name: "Settings" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "General" })).toBeVisible()
    await expect(screen.getByRole("link", { name: "Admin" })).toHaveCount(0)
  })

  test("signing up with an email already in use fails, and signing in works", web, async ({ app, screen, browser, person }) => {
    await asNewVisitor(browser)
    await app.open("/signup")
    await screen.getByLabel("Email").fill(person.email)
    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Create account" }).click()
    await expect(screen.getByRole("alert")).toBeVisible()
    await screen.getByRole("link", { name: "Sign in instead" }).click()
    await screen.getByLabel("Email").fill(person.email)
    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
  })

  test("the admin turns sign-ups off, and the sign-up page says so", web, async ({ app, screen, browser, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    await inBrowser(browser, admin)
    await app.open(`${fresh.origin}/settings/admin`)
    const signups = screen.getByRole("switch", { name: "Allow new accounts" })
    await expect(signups).toBeChecked()
    await signups.click()
    await expect(signups).not.toBeChecked()

    await browser.clearCookies()
    await app.open(`${fresh.origin}/signup`)
    await expect(screen.getByText("Sign-ups are off. Ask the admin for an account.")).toBeVisible()
    await expect(screen.getByLabel("Name")).toHaveCount(0)
  })
})
