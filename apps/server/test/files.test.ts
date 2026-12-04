import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type Client, makeTestApp } from "./harness.ts"

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

const upload = (client: Client, bytes: Uint8Array<ArrayBuffer>, name: string, fields: Record<string, string> = {}) => {
  const form = new FormData()
  form.append("file", new File([bytes], name, { type: "application/octet-stream" }))
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return client.fetch("/api/v1/items/files", { method: "POST", body: form })
}

describe("files API", () => {
  let app: ReturnType<typeof makeTestApp>
  let me: Client
  beforeEach(async () => {
    app = makeTestApp()
    me = app.client()
    await me.signUp("me@aruvi.test")
  })
  afterEach(() => app.close())

  it("uploads an image and serves it back only to its owner", async () => {
    const response = await upload(me, png, "pixel-art.png", { tags: "art, small", note: "tiny" })
    expect(response.status).toBe(200)
    const { item } = await response.json() as { item: { id: string; type: string; title: string; file: { id: string; mimeType: string } } }
    expect(item).toMatchObject({ type: "image", title: "pixel art", file: { mimeType: "image/png" } })

    const file = await me.fetch(`/api/v1/files/${item.file.id}`)
    expect(file.status).toBe(200)
    expect(file.headers.get("content-type")).toBe("image/png")
    expect(file.headers.get("content-security-policy")).toContain("sandbox")
    expect(file.headers.get("x-content-type-options")).toBe("nosniff")
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(png)

    const other = app.client()
    const signup = await other.signUp("other@aruvi.test")
    expect(signup.status, await signup.clone().text()).toBe(200)
    expect((await other.fetch(`/api/v1/files/${item.file.id}`)).status).toBe(404)
    expect((await app.client().fetch(`/api/v1/files/${item.file.id}`)).status).toBe(401)
  })

  it("refuses files that aren't images or PDFs, whatever their name says", async () => {
    const response = await upload(me, new TextEncoder().encode("<html><script>alert(1)</script></html>"), "fake.png")
    expect(response.status).toBe(400)
    expect(((await response.json()) as { message: string }).message).toContain("images and PDFs")
  })
})
