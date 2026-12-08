import { EXTENSION_CLIENTS } from "@aruvi/api/Authorization"
import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { client, signedUp, TestApp } from "./harness.ts"

const extensionOrigin = "chrome-extension://gjflobknghkglnfkdllpkfeejomafodp"

const deviceCode = (clientId: string, origin: string) =>
  Effect.flatMap(client, (browser) =>
    browser.fetch("/api/auth/device/code", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ client_id: clientId, scope: "openid offline_access", resource: "http://localhost:4100/api/v1" })
    }))

layer(TestApp.layer())("browser extension", (it) => {
  it.effect("signs in through the device flow as its own client in each browser", () =>
    Effect.gen(function*() {
      for (const { clientId, name } of Object.values(EXTENSION_CLIENTS)) {
        const response = yield* deviceCode(clientId, extensionOrigin)
        expect(response.status).toBe(200)
        expect(response.headers["access-control-allow-origin"]).toBe(extensionOrigin)
        const { user_code } = (yield* response.json) as { user_code: string }
        const person = yield* signedUp(`${clientId}@example.com`)
        const found = yield* person.json(`/api/auth/device?user_code=${user_code}`)
        expect(found.body).toMatchObject({ client_id: clientId, status: "pending" })
        const publicClient = yield* person.json(`/api/auth/oauth2/public-client?client_id=${clientId}`)
        expect(publicClient.body).toMatchObject({ client_name: name })
      }
    }))

  it.effect("lets extension origins call the API with a token, and no other site", () =>
    Effect.gen(function*() {
      const browser = yield* client
      const preflight = (path: string, origin: string) =>
        browser.fetch(path, {
          method: "OPTIONS",
          headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" }
        })
      const allowed = yield* preflight("/api/v1/items/links", extensionOrigin)
      expect(allowed.status).toBe(204)
      expect(allowed.headers["access-control-allow-origin"]).toBe(extensionOrigin)
      expect(allowed.headers["access-control-allow-headers"]).toBe("authorization,content-type")
      expect(allowed.headers["access-control-allow-credentials"]).toBeUndefined()

      const firefox = yield* preflight("/api/auth/oauth2/token", "moz-extension://4b1d2c3e-1111-2222-3333-444455556666")
      expect(firefox.headers["access-control-allow-origin"]).toBe("moz-extension://4b1d2c3e-1111-2222-3333-444455556666")

      const site = yield* preflight("/api/v1/items/links", "https://example.com")
      expect(site.headers["access-control-allow-origin"]).toBeUndefined()

      // Signing in with a password stays for Aruvi's own pages.
      const signIn = yield* preflight("/api/auth/sign-in/email", extensionOrigin)
      expect(signIn.headers["access-control-allow-origin"]).toBeUndefined()
    }))
})
