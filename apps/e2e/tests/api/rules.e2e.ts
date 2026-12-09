import { eventually } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("rules", () => {
  test("a rule tags and files new saves it matches, once, and shows in Activity under its name", api, async ({ person }) => {
    const folder = await person.json("/api/v1/folders", { method: "POST", body: { name: "Code" } })
    const made = await person.json("/api/v1/rules", {
      method: "POST",
      body: { name: "Repos", query: "site:github.com", actions: { addTags: ["repo"], folder: "Code" } }
    })
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    expect(made.body).toMatchObject({ name: "Repos", enabled: true, actions: { addTags: ["repo"], folder: folder.body.folder.id } })

    const saved = await person.json("/api/v1/items/links", { method: "POST", body: { url: "https://github.com/example/repo" } })
    await person.json("/api/v1/items/links", { method: "POST", body: { url: "https://example.com/other" } })
    const tagged = await eventually(async () => {
      const page = await person.json("/api/v1/items?q=tag:repo")
      return page.body.total === 1 ? page.body.items[0] : undefined
    })
    expect(tagged).toMatchObject({ id: saved.body.item.id, folderId: folder.body.folder.id })
    const log = await person.json("/api/v1/activity")
    const entry = log.body.entries.find((e: { actorKind: string }) => e.actorKind === "system")
    expect(entry).toMatchObject({ clientName: "Rule “Repos”" })

    // Undone, it stays undone.
    await person.json(`/api/v1/activity/${entry.id}/undo`, { method: "POST" })
    expect((await person.json(`/api/v1/rules/${made.body.id}/run`, { method: "POST" })).body).toEqual({ items: 0 })
    expect((await person.json("/api/v1/items?q=tag:repo")).body.total).toBe(0)

    const off = await person.json(`/api/v1/rules/${made.body.id}`, { method: "PATCH", body: { enabled: false } })
    expect(off.body.enabled).toBe(false)
    const refused = await person.json("/api/v1/rules", { method: "POST", body: { name: "x", query: "x", actions: {} } })
    expect(refused.status).toBe(400)
    expect((await person.json(`/api/v1/rules/${made.body.id}`, { method: "DELETE" })).status).toBe(204)
    expect((await person.json("/api/v1/rules")).body).toEqual([])
  })

  test("AI instructions are saved with the person's settings", api, async ({ person }) => {
    const updated = await person.json("/api/v1/me/settings", { method: "PATCH", body: { aiInstructions: "Summaries in Tamil.", aiExistingTagsOnly: true } })
    expect(updated.status, JSON.stringify(updated.body)).toBe(200)
    expect((await person.json("/api/v1/me/settings")).body).toMatchObject({ aiInstructions: "Summaries in Tamil.", aiExistingTagsOnly: true })
  })
})
