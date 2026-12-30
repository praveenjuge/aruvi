/**
 * The `test` every spec uses. Accounts are made over HTTP, not through the
 * sign-up form, so a test starts on the page it checks.
 */
import { type Browser, test as base } from "@e2e-dev/web"
import type config from "../e2e.config.ts"
import { admin, adminEmail, type Person, signIn, signUp, startAruvi, uniqueEmail, visitorIp } from "./aruvi.ts"

export { expect } from "e2e"
export { describe } from "@e2e-dev/web"

export const web = { platforms: ["web"] } as const
export const api = { platforms: ["none"] } as const

const admins = new Map<string, Promise<Person>>()
const adminOf = (origin: string) => {
  const existing = admins.get(origin)
  if (existing !== undefined) return existing
  const made = admin(origin)
  admins.set(origin, made)
  made.catch(() => admins.delete(origin))
  return made
}

export const test = base.extend<{
  person: Person
  me: Person
  admin: Person
  fresh: { readonly origin: string }
  ready: void
}, {}, typeof config>({
  ready: [async ({ app }, use) => {
    await adminOf(app.baseUrl!)
    await use()
  }, { auto: true }],
  person: async ({ app }, use) => {
    // Nobody else can register before the admin.
    await adminOf(app.baseUrl!)
    await use(await signUp(app.baseUrl!, uniqueEmail("person")))
  },
  me: async ({ person, app, browser }, use) => {
    await browser?.setCookies(person.cookies.map((cookie) => ({ ...cookie, url: app.baseUrl! })))
    await use(person)
  },
  admin: async ({ app }, use) => {
    await adminOf(app.baseUrl!)
    const admin = await signIn(app.baseUrl!, adminEmail)
    await use({
      ...admin,
      json: (path, init) => {
        const fromAruvi = new Headers(init?.headers).get("origin") === null
        if (path.startsWith("/api/v1/admin/") && init?.method === "PATCH" && fromAruvi) {
          throw new Error("Other tests share this Aruvi, so its settings stay put. Use `fresh` for one of your own.")
        }
        return admin.json(path, init)
      }
    })
  },
  // oxlint-disable-next-line no-empty-pattern -- fixtures name what they use by destructuring, and this uses nothing
  fresh: async ({}, use) => {
    const aruvi = await startAruvi()
    await use({ origin: aruvi.origin })
    await aruvi.stop()
  }
})

export const signedIn = test.extend({
  me: [async ({ me }, use) => use(me), { auto: true }]
})

export const inBrowser = (browser: Browser, who: Person) =>
  browser.setCookies(who.cookies.map((cookie) => ({ ...cookie, url: who.origin })))

/**
 * Makes the browser's sign-in requests come from an address of their
 * own, so the rate limiter counts them apart from other tests'.
 */
export const asNewVisitor = (browser: Browser) => {
  const ip = visitorIp()
  return browser.route(/\/api\/auth\//, (route) => route.continue({ headers: { ...route.request.headers, "x-forwarded-for": ip } }))
}
