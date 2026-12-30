import { add, adminEmail, password, signUp, uniqueEmail } from "../../support/aruvi.ts"
import { asNewVisitor, describe, expect, inBrowser, signedIn, test, web } from "../../support/test.ts"

describe("signing in", () => {
  test("the first run creates the admin, who signs out and back in", web, async ({ app, screen, browser, fresh }) => {
    await app.open(`${fresh.origin}/`)
    await expect(screen.getByRole("heading", { name: "Set up your Aruvi" })).toBeVisible()
    await screen.getByLabel("Email").fill(adminEmail)
    await screen.getByLabel("Password", { exact: true }).fill("not-the-one-from-cloudflare")
    await screen.getByRole("button", { name: "Create account" }).click()
    await expect(screen.getByRole("alert")).toContainText("That isn't the password you chose on Cloudflare.")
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

  test("without a link the sign-up page says to ask for one", web, async ({ app, screen, browser }) => {
    await asNewVisitor(browser)
    await app.open("/signup")
    await expect(screen.getByText("Only people the admin added can join here. Ask them for a link.")).toBeVisible()
    await expect(screen.getByLabel("Email")).toHaveCount(0)
  })
})

describe("connecting an agent", () => {
  signedIn("Allow sends back only what was signed, and goes where the answer says", web, async ({ app, screen, browser }) => {
    const sent: Array<unknown> = []
    await browser.route("**/api/auth/oauth2/public-client?*", (route) => route.fulfill({ json: { client_id: "https://agent.example/client.json", client_name: "River Agent" } }))
    await browser.route("**/api/auth/oauth2/consent", (route) => {
      sent.push(JSON.parse(route.request.postData!))
      return route.fulfill({ json: { redirect: true, url: `${app.baseUrl}/later?code=from-aruvi` } })
    })
    const signed = "client_id=https%3A%2F%2Fagent.example%2Fclient.json&state=a+b&ba_param=ba_param&ba_param=client_id&ba_param=state&sig=abc"
    await app.open(`/consent?${signed}&unsigned=1`)
    await expect(screen.getByRole("heading", { name: "Allow River Agent to use your library?" })).toBeVisible()
    await screen.getByRole("button", { name: "Allow" }).click()
    await expect(browser).toHaveURL(/\/later\?code=from-aruvi$/)
    expect(sent).toEqual([{ accept: true, oauth_query: signed }])
  })
})

describe("a personal link", () => {
  test("the admin adds someone, who chooses a password and is in", web, async ({ app, screen, browser, admin }) => {
    const email = uniqueEmail("ada")
    await inBrowser(browser, admin)
    await app.open("/settings/admin")
    const accounts = screen.getByRole("region", { name: "Accounts" })
    await expect(accounts.getByRole("button", { name: "Add person" })).toBeDisabled()
    await accounts.getByLabel("Their email").fill(adminEmail)
    await accounts.getByRole("button", { name: "Add person" }).click()
    await expect(accounts.getByText(`${adminEmail} is already here.`)).toBeVisible()
    await accounts.getByLabel("Their email").fill(` ${email} `)
    await accounts.getByRole("button", { name: "Add person" }).click()
    await expect(accounts.getByText(new RegExp(`Send this link to ${email}`))).toBeVisible()
    await expect(accounts.getByRole("row", { name: new RegExp(email) })).toContainText("Not yet")
    const url = await accounts.getByText(/\/password\?token=/).textContent()

    await browser.clearCookies()
    await asNewVisitor(browser)
    await app.open(url!)
    await expect(screen.getByRole("heading", { name: "Choose your password" })).toBeVisible()
    await expect(screen.getByText(`You'll sign in as ${email}`)).toBeVisible()
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByText("Enter your password")).toBeVisible()
    await screen.getByLabel("Password").fill("short")
    await expect(screen.getByText("Use at least 10 characters")).toBeVisible()
    await screen.getByLabel("Password").fill("a-brand-new-password")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await expect(browser).toHaveURL(`${admin.origin}/`)
    await expect(screen.getByRole("link", { name: "Admin" })).toHaveCount(0)

    await app.open(url!)
    await expect(screen.getByText("This link has been used or has expired. Ask the admin for a new one.")).toBeVisible()
  })

  test("a new one replaces a forgotten password", web, async ({ app, screen, browser, admin }) => {
    const member = await signUp(admin.origin, uniqueEmail("forgetful"))
    await inBrowser(browser, admin)
    await app.open("/settings/admin")
    const accounts = screen.getByRole("region", { name: "Accounts" })
    await accounts.getByRole("button", { name: `New link for ${member.email}` }).click()
    const url = await accounts.getByText(/\/password\?token=/).textContent()

    await browser.clearCookies()
    await asNewVisitor(browser)
    await app.open(url!)
    await screen.getByLabel("Password").fill("a-brand-new-password")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    // Whoever was signed in with the old password isn't any more.
    expect((await member.fetch("/api/v1/items")).status).toBe(401)
  })

  test("one opened where someone else is signed in ends in the right library", web, async ({ app, screen, browser, admin, person }) => {
    await person.json("/api/v1/items/notes", { method: "POST", body: { note: "Something of theirs" } })
    await inBrowser(browser, person)
    await app.open("/")
    await expect(screen.getByText("Something of theirs")).toBeVisible()
    await app.open(await add(admin.origin, uniqueEmail("shared-computer")))
    await screen.getByLabel("Password").fill("a-brand-new-password")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await expect(screen.getByText("Something of theirs")).toHaveCount(0)
  })

  test("someone who forgot reads how to get one, and the owner how to choose a new password", web, async ({ app, screen, browser }) => {
    await asNewVisitor(browser)
    await app.open("/login")
    await screen.getByRole("link", { name: "Forgot your password?" }).click()
    await expect(screen.getByText(/Ask the admin for a new link/)).toBeVisible()
    await expect(screen.getByText(/change the secret SETUP_PASSWORD/)).toBeVisible()
    await expect(screen.getByLabel("Password")).toHaveCount(0)
  })
})
