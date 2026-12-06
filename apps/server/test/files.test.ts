import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { type Client, client, signedUp, TestApp } from "./harness.ts"

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

const upload = (browser: Client, bytes: Uint8Array<ArrayBuffer>, name: string, fields: Record<string, string> = {}) => {
  const form = new FormData()
  form.append("file", new File([bytes], name, { type: "application/octet-stream" }))
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return browser.fetch("/api/v1/items/files", { method: "POST", body: form })
}

layer(TestApp.layer(), { buildPerTest: true })("files API", (it) => {
  it.effect("uploads an image and serves it back only to its owner", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      const response = yield* upload(me, png, "pixel-art.png", { tags: "art, small", note: "tiny" })
      expect(response.status).toBe(200)
      const { item } = (yield* response.json) as { item: { id: string; type: string; title: string; file: { id: string; mimeType: string } } }
      expect(item).toMatchObject({ type: "image", title: "pixel art", file: { mimeType: "image/png" } })

      const file = yield* me.fetch(`/api/v1/files/${item.file.id}`)
      expect(file.status).toBe(200)
      expect(file.headers["content-type"]).toBe("image/png")
      expect(file.headers["content-security-policy"]).toContain("sandbox")
      expect(file.headers["x-content-type-options"]).toBe("nosniff")
      expect(new Uint8Array(yield* file.arrayBuffer)).toEqual(png)

      const other = yield* client
      const signup = yield* other.signUp("other@aruvi.test")
      expect(signup.status).toBe(200)
      expect((yield* other.fetch(`/api/v1/files/${item.file.id}`)).status).toBe(404)
      expect((yield* (yield* client).fetch(`/api/v1/files/${item.file.id}`)).status).toBe(401)
    }))

  it.effect("refuses files that aren't images or PDFs, whatever their name says", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      const response = yield* upload(me, new TextEncoder().encode("<html><script>alert(1)</script></html>"), "fake.png")
      expect(response.status).toBe(400)
      expect(((yield* response.json) as { message: string }).message).toContain("images and PDFs")
    }))
})
