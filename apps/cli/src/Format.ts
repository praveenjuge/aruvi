import { type ActivityEntry, type Folder, type Item, type ItemDetail, readingMinutes, type TagSummary } from "@aruvi/api/domain/Item"
import { hostOf } from "@aruvi/api/urls"
import { DateTime } from "effect"

/** The last 8 characters of an id. Commands take these in place of full ids. */
export const shortId = (id: string) => id.slice(-8)

const day = (millis: number) => DateTime.formatIsoDate(DateTime.makeUnsafe(millis))

const fit = (text: string, width: number) => text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width)

const where = (item: Item) => item.url === null ? item.type : hostOf(item.url) ?? item.url

const hashtags = (item: Item) => item.tags.map((tag) => `#${tag.name}`).join(" ")

/** One line per item: short id, title, site or type, tags. */
export const itemLines = (items: ReadonlyArray<Item>) =>
  items.map((item) => [shortId(item.id), fit(item.title || item.url || "Untitled", 50), fit(where(item), 24), hashtags(item)].join("  ").trimEnd())
    .join("\n")

export const itemDetail = (item: ItemDetail) => {
  const person = item.tags.filter((tag) => tag.addedBy === "person").map((tag) => tag.name)
  const ai = item.tags.filter((tag) => tag.addedBy === "ai").map((tag) => tag.name)
  const facts = [
    shortId(item.id),
    item.type,
    `saved ${day(item.savedAt)}`,
    item.folderPath === null ? undefined : `in ${item.folderPath}`,
    item.state === "active" ? undefined : item.state,
    item.pinnedAt === null ? undefined : "pinned",
    item.readLaterAt === null ? undefined : "read later",
    readingMinutes(item.wordCount) === null ? undefined : `${readingMinutes(item.wordCount)} min read`
  ].filter((fact) => fact !== undefined)
  const lines = [item.title || "Untitled"]
  if (item.url !== null) lines.push(item.url)
  lines.push(facts.join(" · "))
  if (person.length > 0) lines.push(`Tags: ${person.join(", ")}`)
  if (ai.length > 0) lines.push(`Tags by AI: ${ai.join(", ")}`)
  if (item.summary !== null) lines.push("", item.summary)
  if (item.note !== "") lines.push("", item.note)
  if (item.fetchStatus === "pending") lines.push("", "Aruvi is still reading this page.")
  if (item.fetchStatus === "failed") lines.push("", `Aruvi couldn't read this page${item.fetchError === null ? "." : `: ${item.fetchError}`}`)
  if (item.content !== null && item.content !== item.note) lines.push("", "---", "", item.content)
  return lines.join("\n")
}

export const folderTree = (folders: ReadonlyArray<Folder>) => {
  const children = new Map<string | null, Array<Folder>>()
  for (const folder of folders) {
    const parent = folder.parentId !== null && folders.some((f) => f.id === folder.parentId) ? folder.parentId : null
    children.set(parent, [...(children.get(parent) ?? []), folder])
  }
  const lines: Array<string> = []
  const walk = (parent: string | null, depth: number) => {
    for (const folder of (children.get(parent) ?? []).toSorted((a, b) => a.name.localeCompare(b.name))) {
      const smart = folder.query === null ? "" : `  (smart: ${folder.query})`
      lines.push(`${"  ".repeat(depth)}${folder.name}  ${folder.itemCount}${smart}`)
      walk(folder.id, depth + 1)
    }
  }
  walk(null, 0)
  return lines.join("\n")
}

export const tagLines = (tags: ReadonlyArray<TagSummary>) =>
  tags.map((tag) => `${tag.name}  ${tag.personCount}${tag.aiCount > 0 ? ` (+${tag.aiCount} by AI)` : ""}`).join("\n")

export const activityLines = (entries: ReadonlyArray<ActivityEntry>) =>
  entries.map((entry) => {
    const who = entry.actorKind === "agent" ? entry.clientName ?? "An agent" : entry.actorKind === "system" ? entry.clientName ?? "Aruvi" : "You"
    const state = entry.undoneAt !== null ? "  (undone)" : ""
    const reason = entry.reason === null ? "" : `  — ${entry.reason}`
    return `${shortId(entry.id)}  ${day(entry.createdAt)}  ${who}: ${entry.summary}${reason}${state}`
  }).join("\n")
