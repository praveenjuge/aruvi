import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, expect, it, vi } from "vitest"
import { password, setupPassword, visitor } from "./visitor.ts"

const MB = 1024 * 1024
const owner = visitor("https://aruvi.someone.workers.dev")

/** The most that was handed to the bucket in one piece. A Worker has 128 MB for everything. */
let largestPiece = 0
let parts = 0
const noticing = (size: unknown) => {
  largestPiece = Math.max(largestPiece, size instanceof Uint8Array ? size.byteLength : 0)
}
const watched = new Proxy(env.FILES, {
  get: (files, name) => {
    if (name === "put") return (key: string, value: Uint8Array, options: R2PutOptions) => (noticing(value), files.put(key, value, options))
    if (name === "createMultipartUpload") {
      return async (key: string, options: R2MultipartOptions) => {
        const upload = await files.createMultipartUpload(key, options)
        return {
          uploadPart: (number: number, value: Uint8Array) => (noticing(value), parts++, upload.uploadPart(number, value)),
          complete: (all: Array<R2UploadedPart>) => upload.complete(all),
          abort: () => upload.abort()
        }
      }
    }
    const value = Reflect.get(files, name, files)
    return typeof value === "function" ? value.bind(files) : value
  }
})

beforeAll(async () => {
  await runInDurableObject(env.ARUVI.getByName("library"), (library) => {
    const { env } = library as unknown as { env: Record<string, unknown> }
    Object.defineProperty(library, "env", { value: { ...env, FILES: watched } })
  })
  expect((await owner.send("/api/auth/sign-up/email", { email: "owner@example.com", password, setupPassword })).status).toBe(200)
})

/** A picture of this size: right at the start, and different throughout. */
const picture = (size: number) => {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 12)) & 0xff
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return bytes
}
/** What people keep there. The daily backup may turn up at any time. */
const count = async () => (await env.FILES.list()).objects.filter(({ key }) => !key.startsWith("aruvi/")).length
const upload = (bytes: Uint8Array<ArrayBuffer>) => {
  const form = new FormData()
  form.set("file", new File([bytes], "falls.png"))
  return owner.fetch("/api/v1/items/files", { method: "POST", body: form })
}
const digest = async (body: ReadableStream | Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", body instanceof Uint8Array ? body : await new Response(body).arrayBuffer())).toString()

it.each([1000, 5 * MB, 50 * MB])("keeps a file of %d bytes as it was, holding only a few megabytes at a time", async (size) => {
  largestPiece = 0
  parts = 0
  const before = await count()
  const bytes = picture(size)
  const response = await upload(bytes)
  expect(response.status).toBe(200)
  const { item } = await response.json() as any
  expect(largestPiece).toBeLessThanOrEqual(5 * MB)
  // It went to the bucket as it came in.
  expect(parts).toBe(Math.floor(size / (5 * MB)))

  const file = await owner.fetch(`/api/v1/files/${item.file.id}`)
  expect(file.headers.get("content-type")).toBe("image/png")
  expect(file.headers.get("content-length")).toBe(`${size}`)
  expect(await digest(file.body!)).toBe(await digest(bytes))
  // It went straight to its place, as the kind of file it is.
  expect(await count()).toBe(before + 1)
  const stored = (await env.FILES.list({ include: ["httpMetadata"] })).objects.find((object) => object.key.includes(item.file.id))
  expect(stored?.httpMetadata?.contentType).toBe("image/png")
}, 30_000)

it("refuses a large file that isn't a picture or a PDF, and one that's too large, and keeps neither", async () => {
  const before = await count()
  expect((await upload(new Uint8Array(20 * MB))).status).toBe(400)
  const tooLarge = await upload(picture(50 * MB + 1))
  expect(tooLarge.status).toBe(400)
  expect(await tooLarge.text()).toContain("at most 50 MB")
  // Nor is one kept when the upload has something else wrong with it.
  const lost = new FormData()
  lost.set("file", new File([picture(2000)], "falls.png"))
  lost.set("folderId", "no-such-folder")
  expect((await owner.fetch("/api/v1/items/files", { method: "POST", body: lost })).status).toBe(404)
  const empty = new FormData()
  empty.set("title", "Falls")
  const missing = await owner.fetch("/api/v1/items/files", { method: "POST", body: empty })
  expect(missing.status).toBe(400)
  expect(await missing.text()).toContain("Choose a file")
  expect(await count()).toBe(before)
}, 30_000)

it("says so when a file is gone from the bucket", async () => {
  const { item } = await (await upload(picture(2000))).json() as any
  for (const { key, size } of (await env.FILES.list()).objects) if (size === 2000) await env.FILES.delete(key)
  expect((await owner.fetch(`/api/v1/files/${item.file.id}`)).status).toBe(404)
})

const exec = (sql: string, ...values: Array<unknown>) =>
  runInDurableObject(env.ARUVI.getByName("library"), (_, state) => state.storage.sql.exec(sql, ...values).toArray())

/** A PDF of one page of text and a picture that makes it this large. */
const paper = (size: number) => {
  const text = "BT /F1 12 Tf 50 700 Td (The Kaveri runs low in summer) Tj ET"
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Count 1/Kids[3 0 R]>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>/XObject<</I 6 0 R>>>>>>",
    `<</Length ${text.length}>>stream\n${text}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"
  ]
  let start = "%PDF-1.4\n"
  const offsets: Array<number> = []
  for (const [n, object] of objects.entries()) {
    offsets.push(start.length)
    start += `${n + 1} 0 obj\n${object}\nendobj\n`
  }
  offsets.push(start.length)
  const picture = size - 1000 - start.length
  start += `6 0 obj\n<</Type/XObject/Subtype/Image/Width 100/Height 100/BitsPerComponent 8/ColorSpace/DeviceGray/Length ${picture}>>stream\n`
  const table = start.length + picture + "\nendstream\nendobj\n".length
  const end = `\nendstream\nendobj\nxref\n0 7\n0000000000 65535 f \n${offsets.map((at) => `${`${at}`.padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 7/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`
  const bytes = new Uint8Array(start.length + picture + end.length).fill(0x41)
  bytes.set(new TextEncoder().encode(start))
  bytes.set(new TextEncoder().encode(end), start.length + picture)
  return bytes
}

it("saves a large PDF from a link as it comes in, and reads its text", async () => {
  const bytes = paper(50 * MB)
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(new Blob([bytes]).stream(), { headers: { "content-type": "application/pdf" } }))
  largestPiece = 0
  parts = 0
  const { item } = await (await owner.send("/api/v1/items/links", { url: "https://example.com/kaveri-study.pdf" })).json() as any
  const saved = async () => (await owner.fetch(`/api/v1/items/${item.id}`)).json() as Promise<any>
  await vi.waitFor(async () => {
    await runDurableObjectAlarm(env.ARUVI.getByName("library"))
    expect((await saved()).fetchStatus).toBe("ok")
  }, { timeout: 20_000, interval: 250 })
  const detail = await saved()
  expect(detail).toMatchObject({ type: "pdf", title: "kaveri study", file: { size: bytes.byteLength } })
  expect((await exec("SELECT markdown FROM item_content WHERE item_id = ?", item.id))[0]!["markdown"]).toContain("The Kaveri runs low in summer")
  expect(largestPiece).toBeLessThanOrEqual(5 * MB)
  expect(parts).toBe(10)
  vi.restoreAllMocks()
}, 40_000)
