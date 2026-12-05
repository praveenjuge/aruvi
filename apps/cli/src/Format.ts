import type { ActivityEntry, Folder, Item, ItemDetail, TagSummary } from "@aruvi/api/domain/Item"
import { DateTime } from "effect"

/** The last 8 characters of an id. Commands take these in place of full ids. */
export const shortId = (id: string) => id.slice(-8)

const day = (millis: number) => DateTime.formatIsoDate(DateTime.makeUnsafe(millis))

const fit = (text: string, width: number) => text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width)

const where = (item: Item) => {
  if (item.url === null) return item.type
  try {
    return new URL(item.url).hostname.replace(/^www\./, "")
  } catch {
    return item.url
  }
}

const hashtags = (item: Item) => item.tags.map((tag) => `#${tag.name}`).join(" ")

/** Folders by id, with each one's full path such as `work/design`. */
export const folderPaths = (folders: ReadonlyArray<Folder>) => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const paths = new Map<string, string>()
  const pathOf = (folder: Folder, seen = new Set<string>()): string => {
    const known = paths.get(folder.id)
    if (known !== undefined) return known
    const parent = folder.parentId === null || seen.has(folder.id) ? undefined : byId.get(folder.parentId)
    seen.add(folder.id)
    const path = parent === undefined ? folder.name : `${pathOf(parent, seen)}/${folder.name}`
    paths.set(folder.id, path)
    return path
  }
  for (const folder of folders) pathOf(folder)
  return paths
}

/** One line per item: short id, title, site or type, tags. */
export const itemLines = (items: ReadonlyArray<Item>) =>
  items.map((item) => [shortId(item.id), fit(item.title || item.url || "Untitled", 50), fit(where(item), 24), hashtags(item)].join("  ").trimEnd())
    .join("\n")

export const itemDetail = (item: ItemDetail, folderPath: string | undefined) => {
  const person = item.tags.filter((tag) => tag.addedBy === "person").map((tag) => tag.name)
  const ai = item.tags.filter((tag) => tag.addedBy === "ai").map((tag) => tag.name)
  const facts = [
    shortId(item.id),
    item.type,
    `saved ${day(item.savedAt)}`,
    folderPath === undefined ? undefined : `in ${folderPath}`,
    item.state === "active" ? undefined : item.state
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
      lines.push(`${"  ".repeat(depth)}${folder.name}  ${folder.itemCount}`)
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
    const who = entry.actorKind === "agent" ? entry.clientName ?? "An agent" : entry.actorKind === "system" ? "Aruvi" : "You"
    const state = entry.undoneAt !== null ? "  (undone)" : ""
    const reason = entry.reason === null ? "" : `  — ${entry.reason}`
    return `${shortId(entry.id)}  ${day(entry.createdAt)}  ${who}: ${entry.summary}${reason}${state}`
  }).join("\n")
