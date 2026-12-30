import { emailedLink } from "../../../../tooling/scripts/local.ts"
import { adminEmail, password, signUp, startAruvi, uniqueEmail } from "../../support/aruvi.ts"
import { asNewVisitor, describe, expect, inBrowser, signedIn, test, web } from "../../support/test.ts"

describe("signing in", () => {
  test("the admin creates their account from an email, signs out and back in", web, async ({ app, screen, browser, fresh }) => {
    await app.open(`${fresh.origin}/`)
    await expect(screen.getByRole("heading", { name: "Create your account" })).toBeVisible()
    await expect(screen.getByText(/Type the address you added as ADMIN_EMAIL/)).toBeVisible()
    await screen.getByLabel("Email").fill("not an email")
    await screen.getByRole("button", { name: "Email me a link" }).click()
    await expect(screen.getByText("That doesn't look like an email address")).toBeVisible()
    await screen.getByLabel("Email").fill(` ${adminEmail} `)
    await screen.getByRole("button", { name: "Email me a link" }).click()
    await expect(screen.getByRole("heading", { name: "Check your inbox" })).toBeVisible()

    const link = await emailedLink(fresh.origin, adminEmail)
    await app.open(link)
    await expect(screen.getByRole("heading", { name: "Choose your password" })).toBeVisible()
    await expect(screen.getByText(`You'll sign in as ${adminEmail}`)).toBeVisible()
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByText("Enter your password")).toBeVisible()
    await screen.getByLabel("Password").fill("short")
    await expect(screen.getByText("Use at least 10 characters")).toBeVisible()
    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Save password" }).click()
    // The last step of setting up, which names the copy on GitHub, so only the admin sees it.
    await expect(browser).toHaveURL(`${fresh.origin}/setup`)
    await expect(screen.getByRole("heading", { name: "Turn on automatic updates" })).toBeVisible()
    await expect(screen.getByRole("link", { name: "Turn on updates" })).toHaveAttribute("href", /^https:\/\/github\.com\/someone\/my-links\/new\/main\?/)
    await screen.getByRole("link", { name: "Skip for now" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await expect(browser).toHaveURL(`${fresh.origin}/`)
    await app.open(link)
    await expect(screen.getByText(/This link has been used or has expired/)).toBeVisible()

    await app.open(`${fresh.origin}/settings`)
    await expect(screen.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Admin" })).toBeVisible()
    await screen.getByRole("button", { name: "Sign out" }).click()
    await expect(browser).toHaveURL(/\/login$/)
    await screen.getByLabel("Email").fill(adminEmail)
    await screen.getByLabel("Password").fill("not-the-password")
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("alert")).toContainText("Wrong email or password")

    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()

    // Registration is off from the start.
    await screen.getByRole("link", { name: "Settings" }).click()
    await screen.getByRole("button", { name: "Sign out" }).click()
    await expect(screen.getByRole("link", { name: "Create an account" })).toHaveCount(0)
    await app.open(`${fresh.origin}/signup`)
    await expect(screen.getByText(/Nobody can create an account here right now/)).toBeVisible()
    await expect(screen.getByLabel("Email")).toHaveCount(0)
  })

  test("each page says so while email isn't set up, without naming an address", web, async ({ app, screen, browser }) => {
    const aruvi = await startAruvi({ EMAIL_FROM: "mail.example.com" })
    try {
      // The owner's first page says what to add on Cloudflare, and takes nothing itself: a stranger may have come first.
      for (const path of ["/", "/signup"]) {
        await app.open(`${aruvi.origin}${path}`)
        await expect(screen.getByRole("heading", { name: "Set up your Aruvi" })).toBeVisible()
        // Cloudflare may hide what was typed, so the page says which of the two is wrong.
        await expect(screen.getByText("Aruvi has it")).toHaveCount(1)
        await expect(screen.getByText(/This isn't an email address/)).toBeVisible()
        for (const name of ["ADMIN_EMAIL", "EMAIL_FROM"]) await expect(screen.getByRole("button", { name: `Copy ${name}` })).toBeVisible()
        await expect(screen.getByRole("link", { name: "Open Cloudflare settings" })).toHaveAttribute("href", "https://dash.cloudflare.com/?to=/:account/workers-and-pages")
        await expect(browser.locator("input")).toHaveCount(0)
        // Nor does it say who the admin is, or where their copy of the code is.
        const page = await browser.locator("body").textContent()
        for (const secret of [adminEmail, "my-links"]) expect(page).not.toContain(secret)
      }
      await screen.getByRole("button", { name: "Let a domain send email" }).click()
      await expect(screen.getByRole("link", { name: "Open Email Sending" })).toHaveAttribute("href", "https://dash.cloudflare.com/?to=/:account/email-service/sending")
      await screen.getByRole("button", { name: "My domain can send" }).click()
      await screen.getByRole("button", { name: "Check now" }).click()
      await expect(screen.getByText(/Looking for both addresses/)).toBeVisible()
      // Once Cloudflare has brought them, the page goes on by itself.
      await browser.route("**/api/v1/session*", (route) => route.fulfill({ json: { user: null, registration: "admin", email: "ready", addresses: null, linkFor: null } }))
      await expect(screen.getByLabel("Email")).toBeVisible()
      await expect(screen.getByRole("heading", { name: "Create your account" })).toBeVisible()
      await browser.unroute("**/api/v1/session*")
      for (const [path, fields] of [["/password", 0], ["/login", 1]] as const) {
        await app.open(`${aruvi.origin}${path}`)
        await expect(screen.getByText("Email isn't set up yet.")).toBeVisible()
        await expect(screen.getByRole("link", { name: /here's how to set it up/ })).toHaveAttribute("href", "https://aruvi.praveenjuge.com/email")
        await expect(screen.getByLabel("Email")).toHaveCount(fields)
        expect(await browser.locator("body").textContent()).not.toContain("@")
      }
    } finally {
      await aruvi.stop()
    }
  })

  test("says it was Cloudflare that refused an email, rather than that nothing is set up", web, async ({ app, screen, browser }) => {
    await browser.route("**/api/v1/session*", (route) => route.fulfill({ json: { user: null, registration: "admin", email: "refused", addresses: null, linkFor: null } }))
    await app.open("/signup")
    await expect(screen.getByText("Cloudflare refused to send Aruvi's email.")).toBeVisible()
    await expect(screen.getByText("Email isn't set up yet.")).toHaveCount(0)
    await expect(screen.getByRole("link", { name: /here's how to fix it/ })).toHaveAttribute("href", "https://aruvi.praveenjuge.com/email#if-cloudflare-refuses-the-email")
    await expect(screen.getByRole("link", { name: "Open Cloudflare settings" })).toBeVisible()
    // It can be asked for again once it's fixed.
    await expect(screen.getByLabel("Email")).toBeVisible()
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

describe("a forgotten password", () => {
  test("is replaced with a link by email, which signs out everyone who was in", web, async ({ app, screen, browser, admin }) => {
    const member = await signUp(admin.origin, uniqueEmail("forgetful"))
    await asNewVisitor(browser)
    await app.open("/login")
    await screen.getByRole("link", { name: "Forgot your password?" }).click()
    const since = Date.now()
    await screen.getByLabel("Email").fill(member.email)
    await screen.getByRole("button", { name: "Email me a link" }).click()
    await expect(screen.getByText(`If ${member.email} has an account here, a link is on its way. It works once, for an hour.`)).toBeVisible()
    await app.open(await emailedLink(admin.origin, member.email, since))
    await screen.getByLabel("Password").fill("a-brand-new-password")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    expect((await member.fetch("/api/v1/items")).status).toBe(401)
  })

  test("a link opened where someone else is signed in ends in the right library", web, async ({ app, screen, browser, admin, person }) => {
    const other = await signUp(admin.origin, uniqueEmail("shared-computer"))
    await person.json("/api/v1/items/notes", { method: "POST", body: { note: "Something of theirs" } })
    await inBrowser(browser, person)
    await app.open("/")
    await expect(screen.getByText("Something of theirs")).toBeVisible()
    const since = Date.now()
    await other.json("/api/auth/request-password-reset", { method: "POST", body: { email: other.email } })
    await app.open(await emailedLink(admin.origin, other.email, since))
    await screen.getByLabel("Password").fill("a-brand-new-password")
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await expect(screen.getByText("Something of theirs")).toHaveCount(0)
  })
})
