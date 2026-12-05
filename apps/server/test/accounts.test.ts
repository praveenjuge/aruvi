import { describe, expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { client, TestApp } from "./harness.ts"

layer(TestApp.layer(), { buildPerTest: true })("accounts", (it) => {
  it.effect("makes the first account the admin and later ones members", () =>
    Effect.gen(function*() {
      const admin = yield* client
      expect((yield* admin.json("/api/v1/session")).body).toMatchObject({ user: null, firstRun: true })
      expect((yield* admin.signUp("admin@aruvi.test")).status).toBe(200)
      expect((yield* admin.json("/api/v1/session")).body.user).toMatchObject({ email: "admin@aruvi.test", role: "admin" })

      const member = yield* client
      expect((yield* member.signUp("member@aruvi.test")).status).toBe(200)
      expect((yield* member.json("/api/v1/session")).body.user.role).toBe("member")
      expect((yield* member.json("/api/v1/admin/settings")).status).toBe(403)
    }))

  it.effect("lets the admin turn sign-ups off", () =>
    Effect.gen(function*() {
      const admin = yield* client
      yield* admin.signUp("admin@aruvi.test")
      const update = yield* admin.json("/api/v1/admin/settings", { method: "PATCH", body: { signupEnabled: false } })
      expect(update.body).toMatchObject({ signupEnabled: false, signupForcedOff: false })

      const stranger = yield* client
      expect((yield* stranger.json("/api/v1/session")).body.signupOpen).toBe(false)
      expect((yield* stranger.signUp("late@aruvi.test")).status).toBe(403)
    }))

  it.effect("rejects API calls without a session, and writes from other sites", () =>
    Effect.gen(function*() {
      const anonymous = yield* client
      expect((yield* anonymous.json("/api/v1/admin/users")).status).toBe(401)

      const admin = yield* client
      yield* admin.signUp("admin@aruvi.test")
      const crossSite = yield* admin.json("/api/v1/admin/settings", {
        method: "PATCH",
        headers: { origin: "https://evil.example" },
        body: { signupEnabled: true }
      })
      expect(crossSite.status).toBe(403)
    }))
})

describe("sign-ups forced off", () => {
  layer(TestApp.layer({ signupForcedOff: true }))((it) => {
    it.effect("still lets the first account in, then blocks everyone else", () =>
      Effect.gen(function*() {
        expect((yield* (yield* client).signUp("admin@aruvi.test")).status).toBe(200)
        expect((yield* (yield* client).signUp("second@aruvi.test")).status).toBe(403)
      }))
  })
})
