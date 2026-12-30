import { visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("feeds and shared links", () => {
  test("a feed that can't be reached is refused, and feeds belong to their person", api, async ({ person }) => {
    const refused = await person.json("/api/v1/feeds", { method: "POST", body: { url: "http://127.0.0.1:9/feed" } })
    expect(refused.status).toBe(400)
    expect(refused.body.message).toBe("The site couldn't be reached.")
    expect((await person.json("/api/v1/feeds")).body).toEqual([])
    expect((await person.json("/api/v1/feeds/nope/check", { method: "POST" })).status).toBe(404)
  })

  test("a shared item, folder and tag open for anyone, with a feed, until the link is turned off", api, async ({ app, person }) => {
    const origin = app.baseUrl!
    const folder = await person.json("/api/v1/folders", { method: "POST", body: { name: "Reading <list>" } })
    const saved = await person.json("/api/v1/items/links", {
      method: "POST",
      body: { url: "https://example.com/a", title: "A <b>bold</b> post", note: "My note & more", folderId: folder.body.folder.id, tags: ["design"] }
    })
    const item = await person.json("/api/v1/me/shares", { method: "POST", body: { kind: "item", target: saved.body.item.id } })
    expect(item.status, JSON.stringify(item.body)).toBe(200)
    expect(item.body).toMatchObject({ kind: "item", label: "A <b>bold</b> post", expiresAt: null })
    expect(item.body.url).toMatch(new RegExp(`^${origin}/s/[\\w-]{32}-[\\w-]{24}$`))

    const stranger = visitor(origin)
    const page = await stranger.fetch(item.body.url)
    expect(page.status).toBe(200)
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'")
    expect(page.headers.get("referrer-policy")).toBe("no-referrer")
    expect(page.headers.get("x-robots-tag")).toContain("noindex")
    const html = await page.text()
    expect(html).toContain("A &lt;b&gt;bold&lt;/b&gt; post")
    expect(html).toContain("My note &amp; more")
    expect(html).not.toContain("<b>bold</b>")
    expect((await stranger.fetch(`${item.body.url}/feed.xml`)).status).toBe(404)

    const list = await person.json("/api/v1/me/shares", { method: "POST", body: { kind: "folder", target: folder.body.folder.id, days: 7 } })
    expect(list.body.expiresAt).toBeGreaterThan(Date.now())
    const listPage = await (await stranger.fetch(list.body.url)).text()
    expect(listPage).toContain("Reading &lt;list&gt;")
    expect(listPage).toContain(`href="https://example.com/a"`)
    expect(listPage).not.toContain("My note")
    const feed = await stranger.fetch(`${list.body.url}/feed.xml`)
    expect(feed.headers.get("content-type")).toContain("application/rss+xml")
    expect(await feed.text()).toContain("<link>https://example.com/a</link>")

    const tag = await person.json("/api/v1/me/shares", { method: "POST", body: { kind: "tag", target: "design" } })
    expect(await (await stranger.fetch(tag.body.url)).text()).toContain("#design")
    expect((await person.json("/api/v1/me/shares")).body).toHaveLength(3)
    expect((await person.json(`/api/v1/me/shares?kind=item&target=${saved.body.item.id}`)).body).toHaveLength(1)

    // Another person can't share what isn't theirs, and an API token can't share at all.
    const token = await person.json("/api/v1/account/tokens", { method: "POST", body: { name: "Script", access: "write" } })
    const script = await visitor(origin).json("/api/v1/me/shares", {
      method: "POST",
      headers: { authorization: `Bearer ${token.body.secret}` },
      body: { kind: "item", target: saved.body.item.id }
    })
    expect(script.status).toBe(403)

    expect((await person.json(`/api/v1/me/shares/${item.body.id}`, { method: "DELETE" })).status).toBe(204)
    const gone = await stranger.fetch(item.body.url)
    expect(gone.status).toBe(404)
    expect(await gone.text()).toContain("doesn't work anymore")
    expect((await stranger.fetch(`${origin}/s/not-a-real-token-at-all`)).status).toBe(404)
  })
})
