import type { Actor } from "@aruvi/api/domain/User"
import type { SavedFolder, SavedItem } from "@aruvi/api/LibraryApi"
import { feedUrl } from "./feed.ts"
import { type PageName, pages } from "./pages.ts"

/** Asks the library's own API, as a person or an agent would. */
export type Ask = (method: "POST" | "PATCH", path: string, body: unknown, actor?: Actor) => Promise<unknown>

export interface Teller {
  readonly ask: Ask
  /** Sets the clock to so many days ago, and lets the library finish its work. */
  readonly on: (daysAgo: number) => Promise<void>
}

export const agent = { clientId: "https://claude.ai/oauth/claude-code-client-metadata", clientName: "Claude Code" }
const theAgent: Actor = { _tag: "Agent", ...agent, source: "mcp" }

/** Fills an empty library with two months of one made-up person's saving, oldest first. */
export const fillLibrary = async ({ ask, on }: Teller) => {
  const folder = async (name: string, parentId?: string) =>
    (await ask("POST", "/folders", { name, ...(parentId === undefined ? {} : { parentId }) }) as typeof SavedFolder.Type).folder.id
  const save = async (page: PageName, more: { readonly folderId?: string; readonly tags?: ReadonlyArray<string>; readonly note?: string } = {}, actor?: Actor, reason?: string) =>
    (await ask("POST", "/items/links", { url: pages[page].url, ...more, ...(reason === undefined ? {} : { reason }) }, actor) as typeof SavedItem.Type).item.id
  const write = async (note: string, more: { readonly folderId?: string; readonly tags?: ReadonlyArray<string> } = {}) =>
    (await ask("POST", "/items/notes", { note, ...more }) as typeof SavedItem.Type).item.id
  const highlight = async (day: number, itemId: string, quote: string, note = "") => {
    // A page has to be read before a passage of it can be marked.
    await on(day)
    await ask("POST", "/highlights", { itemId, quote, note })
  }

  await on(58)
  const reading = await folder("Reading")
  const kitchen = await folder("Kitchen")
  const travel = await folder("Travel")
  const tamilNadu = await folder("Tamil Nadu", travel)
  const design = await folder("Design")
  const code = await folder("Code")

  await on(55)
  await save("twelve-factor-config", { folderId: code })
  await on(51)
  const sqlite = await save("when-to-use-sqlite", { folderId: code, tags: ["databases"] })
  await on(47)
  await save("typeface", { folderId: design, tags: ["type"] })
  await on(44)
  const bread = await save("bread", { folderId: kitchen })
  await on(40)
  await write("# Dosa batter\n\nSoak 3 cups rice and 1 cup urad dal for 6 hours. Grind smooth, add salt, and leave it overnight to ferment.\n\n- A pinch of fenugreek helps it rise\n- Thin it with water before each dosa\n- In winter, leave it near the stove", { folderId: kitchen, tags: ["food", "recipe"] })
  await on(37)
  const waterfall = await save("waterfall", { tags: ["water"] })
  await on(34)
  await save("css-grid", { folderId: design })
  await on(31)
  const principles = await save("design-principles", { folderId: design, tags: ["design"] })
  await highlight(30.9, principles, "Making something look simple is easy. Making something simple to use is much harder", "Put this on the wall.")

  await on(28)
  await ask("POST", "/rules", { name: "Trains go to Travel", query: "tag:trains", actions: { folder: "Travel", addTags: ["trip"] } })
  await ask("POST", "/rules", { name: "Read papers later", query: "site:journals.plos.org", actions: { readLater: true } })
  await on(26)
  await save("nilgiri-railway", { tags: ["trains"] })
  await on(24)
  await ask("POST", "/feeds", { url: feedUrl, folder: "Reading" })
  await on(22)
  await save("rust-ownership", { folderId: code, tags: ["rust"] })
  await on(20)
  const wabiSabi = await save("wabi-sabi", { folderId: design })
  await highlight(19.9, wabiSabi, "imperfect, impermanent, and incomplete")
  await on(18)
  await save("ten-simple-rules", {})
  await on(16)
  const ghats = await save("western-ghats", { folderId: tamilNadu })
  const kodaikanal = await save("kodaikanal", { folderId: tamilNadu, tags: ["trip"] })
  await on(15)
  const plan = await write("# Hill trip, first ideas\n\n1. Toy train from Mettupalayam, leaves at 7:10\n2. Two nights in Coonoor\n3. Bus to Kodaikanal\n\nBook the train first. It fills up weeks ahead.", { folderId: tamilNadu, tags: ["trip"] })

  await on(12)
  await save("connect-agents", { tags: ["agents"] })
  await on(11)
  await save("living-root-bridge", {}, theAgent, "You asked for more places like the stepwells, where people build with what grows there.")
  await save("monsoon", { folderId: tamilNadu }, theAgent, "Your hill trip is in the rains, so this explains when they start.")
  await ask("POST", "/items/bulk", { ids: [ghats, kodaikanal], addTags: ["trip"], reason: "Gathering everything for the hill trip under one tag." }, theAgent)
  await on(9)
  await ask("POST", "/folders", { name: "Water everywhere", query: "tag:water" })
  await ask("POST", "/folders", { name: "Trip pages", query: "tag:trip" })
  await on(8)
  const coffee = await save("filter-coffee", { folderId: kitchen, tags: ["coffee"] })
  await highlight(7.8, coffee, "The beans are dark roasted, ground, and blended with chicory", "Ask for 80:20 at the shop.")
  await on(6)
  await save("idli", { folderId: kitchen })
  await on(5)
  const quote = await write("# A line to keep\n\n> We shape our tools, and then our tools shape us.\n\nHeard on a walk. Find out who said it first.", { folderId: reading })
  await on(4)
  await save("yosemite-waterfalls", {})
  await on(3)
  await ask("PATCH", `/items/${quote}`, { addTags: ["quotes"], reason: "Your other notes have a tag, so this one can be found too." }, theAgent)
  await ask("POST", "/items/bulk", { ids: [waterfall], folderId: reading, reason: "It was the only page left without a folder from last month." }, theAgent)
  await on(2)
  const webb = await save("webb", { folderId: reading })
  await on(1)
  await write("# Welcome\n\nThis is a demo library. Everything in it works: search, tags, folders, highlights and undo. Change what you like, and it all comes back when you reload.\n\nTo see what an AI agent changed, and why, open **Settings › Activity**.", { tags: ["aruvi"] })

  await ask("POST", "/items/bulk", { ids: [plan], pinned: true })
  await ask("POST", "/items/bulk", { ids: [webb, sqlite], readLater: true })
  await ask("POST", "/items/bulk", { ids: [bread], archived: true })
  await on(0.1)
}
