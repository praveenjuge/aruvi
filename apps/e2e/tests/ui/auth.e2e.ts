import { adminEmail, invite, password, setupPassword, signUp, uniqueEmail, visitor } from "../../support/aruvi.ts"
import { asNewVisitor, cloudflareTest, describe, expect, inBrowser, onCloudflare, test, web } from "../../support/test.ts"

describe("signing in", () => {
  test("the first run creates the admin, who signs out and back in", web, async ({ app, screen, browser, fresh }) => {
    await app.open(`${fresh.origin}/`)
    await expect(screen.getByRole("heading", { name: "Create the admin account" })).toBeVisible()
    if (onCloudflare) await screen.getByLabel("Setup password").fill(setupPassword)
    await screen.getByLabel("Email").fill(adminEmail)
    await screen.getByLabel("Password", { exact: true }).fill(password)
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
    await app.open(`/signup?invite=${await invite(app.baseUrl!)}`)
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
    await app.open(`/signup?invite=${await invite(app.baseUrl!)}`)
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

  test("without an invite link the sign-up page says to ask for one", web, async ({ app, screen, browser }) => {
    await asNewVisitor(browser)
    await app.open("/signup")
    await expect(screen.getByText("You need an invite link to make an account. Ask the admin for one.")).toBeVisible()
    await expect(screen.getByLabel("Email")).toHaveCount(0)
  })
})

describe("forgotten passwords", () => {
  test("the admin makes a reset link, and it chooses a new password once", web, async ({ app, screen, browser, admin }) => {
    const member = await signUp(admin.origin, uniqueEmail("forgetful"))
    await inBrowser(browser, admin)
    await app.open("/settings/admin")
    const accounts = screen.getByRole("region", { name: "Accounts" })
    await accounts.getByRole("button", { name: `Make a reset link for ${member.email}` }).click()
    await expect(accounts.getByText(new RegExp(`Send this link to ${member.email}`))).toBeVisible()
    const url = await accounts.getByText(/\/reset\?token=/).textContent()

    await browser.clearCookies()
    await asNewVisitor(browser)
    await app.open(url!)
    await expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeVisible()
    await expect(screen.getByText(`For ${member.email}`)).toBeVisible()
    await screen.getByLabel("New password").fill("short")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByText("Use at least 10 characters")).toBeVisible()
    await screen.getByLabel("New password").fill("a-brand-new-password")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByText(/Your password is changed/)).toBeVisible()
    // Whoever was signed in with the old password isn't any more.
    expect((await member.fetch("/api/v1/items")).status).toBe(401)

    await screen.getByRole("link", { name: "Sign in", exact: true }).click()
    await screen.getByLabel("Email").fill(member.email)
    await screen.getByLabel("Password").fill("a-brand-new-password")
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()

    await app.open(url!)
    await expect(screen.getByText("This reset link has been used or has expired. Ask the admin for a new one.")).toBeVisible()
  })

  cloudflareTest("the owner gets back in with the setup password", web, async ({ app, screen, browser, fresh }) => {
    await signUp(fresh.origin, adminEmail)
    await asNewVisitor(browser)
    await app.open(`${fresh.origin}/login`)
    await screen.getByRole("link", { name: "Forgot your password?" }).click()
    await expect(screen.getByText(/Ask the admin for a reset link/)).toBeVisible()
    await screen.getByLabel("Setup password").fill("not-the-setup-password")
    await screen.getByRole("button", { name: "Continue" }).click()
    await expect(screen.getByRole("alert")).toContainText("That isn't this Aruvi's setup password.")
    await screen.getByLabel("Setup password").fill(setupPassword)
    await screen.getByRole("button", { name: "Continue" }).click()
    await expect(screen.getByText(`For ${adminEmail}`)).toBeVisible()
    await screen.getByLabel("New password").fill("owners-new-password")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByText(/Your password is changed/)).toBeVisible()
    const back = await visitor(fresh.origin).json("/api/auth/sign-in/email", { method: "POST", body: { email: adminEmail, password: "owners-new-password" } })
    expect(back.status).toBe(200)
  })
})
