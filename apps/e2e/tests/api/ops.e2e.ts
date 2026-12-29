import { adminEmail, signUp } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("running an Aruvi", () => {
  test("the update check is off until the admin turns it on", api, async ({ fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    const settings = await admin.json("/api/v1/admin/settings")
    expect(settings.body).toMatchObject({ updateCheck: false, update: null })
    const off = await admin.json("/api/v1/admin/settings", { method: "PATCH", body: { updateCheck: false } })
    expect(off.body).toMatchObject({ updateCheck: false, update: null })
  })
})
