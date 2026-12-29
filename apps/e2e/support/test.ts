/**
 * The `test` every spec uses. Accounts are made over HTTP, not through the
 * sign-up form, so a test starts on the page it checks.
 */
import { type Browser, test as base } from "@e2e-dev/web"
import type config from "../e2e.config.ts"
import { admin, adminEmail, type Person, signIn, signUp, startAruvi, uniqueEmail, visitorIp } from "./aruvi.ts"

export { expect } from "e2e"
export { describe } from "@e2e-dev/web"

/** Runs a test in Chromium, on the `desktop` target. */
export const web = { platforms: ["web"] } as const
/** Runs a test with no browser, on the `api` target: REST, MCP and the `aruvi` command. */
export const api = { platforms: ["none"] } as const

/** The suite is testing the Cloudflare Worker, not `aruvi serve`. */
export const onCloudflare = process.env.ARUVI_E2E_WORKER === "1"

/** The admin of each Aruvi this worker has used, made once, so no test meets the first-run page by surprise. */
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
  /** A new member of this target's Aruvi, signed in over HTTP only. */
  person: Person
  /** The same new member, also signed in in the browser. */
  me: Person
  /** The admin, signed in over HTTP only. */
  admin: Person
  /** An Aruvi of the test's own, still on its first run. */
  fresh: { readonly origin: string; readonly dataDir: string }
  /** Makes sure the target's Aruvi is past its first run. */
  ready: void
}, {}, typeof config>({
  ready: [async ({ app }, use) => {
    await adminOf(app.baseUrl!)
    await use()
  }, { auto: true }],
  person: async ({ app }, use) => {
    // The admin comes first, or this member would become it.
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
        if (path === "/api/v1/admin/settings" && init?.method === "PATCH" && fromAruvi) {
          throw new Error("Other tests share this Aruvi, so its settings stay put. Use `fresh` for one of your own.")
        }
        return admin.json(path, init)
      }
    })
  },
  // oxlint-disable-next-line no-empty-pattern -- fixtures name what they use by destructuring, and this uses nothing
  fresh: async ({}, use) => {
    // The pages these tests save, and the webhooks they get, are on this machine.
    const aruvi = await startAruvi({ ARUVI_REACH_PRIVATE_NETWORKS: "on" })
    await use({ origin: aruvi.origin, dataDir: aruvi.dataDir })
    await aruvi.stop()
  }
})

/** `test` with a new member signed in in the browser, for tests that only need someone there. */
export const signedIn = test.extend({
  me: [async ({ me }, use) => use(me), { auto: true }]
})

/** Signs `who` in in the browser too. */
export const inBrowser = (browser: Browser, who: Person) =>
  browser.setCookies(who.cookies.map((cookie) => ({ ...cookie, url: who.origin })))

/**
 * Makes the browser's sign-ins and sign-ups come from an address of their
 * own, so the rate limiter counts them apart from other tests'.
 */
export const asNewVisitor = (browser: Browser) => {
  const ip = visitorIp()
  return browser.route(/\/api\/auth\//, (route) => route.continue({ headers: { ...route.request.headers, "x-forwarded-for": ip } }))
}

/** For what only `aruvi serve` has: a data directory and environment switches. */
export const serverTest = test.skipIf(onCloudflare)

/** For what only the Worker has: the setup password. */
export const cloudflareTest = test.skipIf(!onCloudflare)
