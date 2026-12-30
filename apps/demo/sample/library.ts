import type { Actor } from "@aruvi/api/domain/User"
import type { SavedFolder, SavedItem } from "@aruvi/api/LibraryApi"
import { feedUrl } from "./feed.ts"
import { type ImageName, images, type PageName, pages, pictureFile, noteOf } from "./pages.ts"

/** Asks the library's own API, as a person or an agent would. */
export type Ask = (method: "POST" | "PATCH", path: string, body: unknown, actor?: Actor) => Promise<unknown>

export interface Teller {
  /** Whether the newest thing saved is a note about the demo. */
  readonly welcome: boolean
  readonly ask: Ask
  /** What one of the demo's own files holds. */
  readonly read: (path: string) => Promise<Uint8Array<ArrayBuffer>>
  /** Sets the clock to so many days ago, and lets the library finish its work. */
  readonly on: (daysAgo: number) => Promise<void>
}

export const agent = { clientId: "https://claude.ai/oauth/claude-code-client-metadata", clientName: "Claude Code" }
export const theAgent: Actor = { _tag: "Agent", ...agent, source: "mcp" }

/** Fills an empty library with two months of one made-up person's saving, oldest first. */
export const fillLibrary = async ({ welcome, ask, on, read }: Teller) => {
  const folder = async (name: string, parentId?: string) =>
    (await ask("POST", "/folders", { name, ...(parentId === undefined ? {} : { parentId }) }) as typeof SavedFolder.Type).folder.id
  const save = async (page: PageName, more: { readonly folderId?: string; readonly tags?: ReadonlyArray<string>; readonly note?: string } = {}, actor?: Actor, reason?: string) =>
    (await ask("POST", "/items/links", { url: pages[page].url, ...more, ...(reason === undefined ? {} : { reason }) }, actor) as typeof SavedItem.Type).item.id
  const write = async (note: string, more: { readonly folderId?: string; readonly tags?: ReadonlyArray<string> } = {}) =>
    (await ask("POST", "/items/notes", { note, ...more }) as typeof SavedItem.Type).item.id
  const keep = async (name: ImageName, folderId: string, tags: ReadonlyArray<string>) => {
    const form = new FormData()
    form.set("file", new File([await read(pictureFile(name))], `${name}.webp`, { type: "image/webp" }))
    form.set("title", images[name].title)
    form.set("note", noteOf(name))
    form.set("folderId", folderId)
    form.set("tags", tags.join(","))
    return (await ask("POST", "/items/files", form) as typeof SavedItem.Type).item.id
  }
  const highlight = async (day: number, itemId: string, quote: string, note = "") => {
    // A page has to be read before a passage of it can be marked.
    await on(day)
    await ask("POST", "/highlights", { itemId, quote, note })
  }

  await on(58)
  const reading = await folder("Reading")
  const art = await folder("Art")
  const architecture = await folder("Architecture")
  const photography = await folder("Photography")
  const design = await folder("Design")
  const kitchen = await folder("Kitchen")
  const travel = await folder("Travel")
  const tamilNadu = await folder("Tamil Nadu", travel)
  const japan = await folder("Japan", travel)
  const code = await folder("Code")

  await on(57)
  await save("connect-agents", { tags: ["agents"] })
  await on(56)
  await save("twelve-factor-config", { folderId: code })
  await on(54)
  const sqlite = await save("when-to-use-sqlite", { folderId: code, tags: ["databases"] })
  await save("grande-jatte", { folderId: art })
  await on(52)
  await save("typeface", { folderId: design, tags: ["type"] })
  await save("elevator-ornament", { folderId: architecture })
  await on(50)
  const bread = await save("bread", { folderId: kitchen })
  await on(48)
  const meditations = await save("meditations", { folderId: reading, tags: ["books"] })
  await highlight(47.9, meditations, "Begin the morning by saying to thyself", "Read this one on Mondays.")
  await on(46)
  await write("# Dosa batter\n\nSoak 3 cups rice and 1 cup urad dal for 6 hours. Grind smooth, add salt, and leave it overnight to ferment.\n\n- A pinch of fenugreek helps it rise\n- Thin it with water before each dosa\n- In winter, leave it near the stove", { folderId: kitchen, tags: ["food", "recipe"] })
  await on(44)
  await save("cloudy-sky", { folderId: photography })
  await keep("procession", art, ["art", "india"])
  await on(42)
  const waterfall = await save("waterfall", { tags: ["water"] })
  await on(40)
  await save("css-grid", { folderId: design })
  await on(38)
  await save("basket-of-apples", { folderId: art })
  await on(36)
  await save("trading-room", { folderId: architecture })
  await on(34)
  const principles = await save("design-principles", { folderId: design, tags: ["design"] })
  await highlight(33.9, principles, "Making something look simple is easy. Making something simple to use is much harder", "Put this on the wall.")

  await on(32)
  await ask("POST", "/rules", { name: "Trains go to Travel", query: "tag:trains type:link site:en.wikipedia.org", actions: { folder: "Travel", addTags: ["trip"] } })
  await ask("POST", "/rules", { name: "Read papers later", query: "site:journals.plos.org", actions: { readLater: true } })
  await on(31)
  await save("nilgiri-railway", { tags: ["trains"] })
  await keep("normandy-train", art, ["art", "trains"])
  await on(29)
  await ask("POST", "/feeds", { url: feedUrl, folder: "Reading" })
  await on(28)
  await save("rust-ownership", { folderId: code, tags: ["rust"] })
  await on(27)
  await save("stacks-of-wheat", { folderId: art })
  await on(26)
  const wabiSabi = await save("wabi-sabi", { folderId: design })
  await highlight(25.9, wabiSabi, "imperfect, impermanent, and incomplete")
  await on(25)
  await keep("hamamatsu", japan, ["japan", "print"])
  await on(24)
  await save("ten-simple-rules", {})
  await on(23)
  const walden = await save("walden", { folderId: reading, tags: ["books"] })
  await highlight(22.9, walden, "I went to the woods because I wished to live deliberately")
  await on(22)
  const ghats = await save("western-ghats", { folderId: tamilNadu })
  const kodaikanal = await save("kodaikanal", { folderId: tamilNadu, tags: ["trip"] })
  const plan = await write("# Hill trip, first ideas\n\n1. Toy train from Mettupalayam, leaves at 7:10\n2. Two nights in Coonoor\n3. Bus to Kodaikanal\n\nBook the train first. It fills up weeks ahead.", { folderId: tamilNadu, tags: ["trip"] })
  await on(20)
  await save("hand-of-man", { folderId: photography })
  await save("the-bedroom", { folderId: art })
  await on(19)
  await keep("swan-house-carpet", design, ["craft", "pattern"])
  await on(18)
  await save("alpine-architecture", { folderId: architecture })
  await on(17)
  await save("living-root-bridge", { folderId: architecture }, theAgent, "You asked for more places like the stepwells, where people build with what grows there.")
  await save("monsoon", { folderId: tamilNadu }, theAgent, "Your hill trip is in the rains, so this explains when they start.")
  await ask("POST", "/items/bulk", { ids: [ghats, kodaikanal], addTags: ["trip"], reason: "Gathering everything for the hill trip under one tag." }, theAgent)
  await on(16)
  await save("ikebana", { folderId: japan })
  await on(15)
  await ask("POST", "/folders", { name: "Water everywhere", query: "tag:water" })
  await ask("POST", "/folders", { name: "Trip pages", query: "tag:trip" })
  await on(14)
  const coffee = await save("filter-coffee", { folderId: kitchen, tags: ["coffee"] })
  await highlight(13.8, coffee, "The beans are dark roasted, ground, and blended with chicory", "Ask for 80:20 at the shop.")
  await on(13)
  await save("shower-below-the-summit", { folderId: art })
  await save("tea-bowl", { folderId: design })
  await on(12)
  await save("idli", { folderId: kitchen })
  await on(11)
  await keep("cranes", art, ["art", "japan"])
  await write("# Colours for the study\n\n- Walls: warm white, nothing blue\n- Shelves: the dark green of the Tiffany lamp\n- One chair in Van Gogh yellow\n\nLook at samples in the evening, by lamplight.", { folderId: design, tags: ["color", "home"] })
  await on(10)
  await save("big-temple", { folderId: tamilNadu })
  await save("yosemite-waterfalls", { folderId: travel })
  await on(9)
  await save("flower-clouds", { folderId: art })
  await on(8)
  const tea = await save("book-of-tea", { folderId: reading, tags: ["books"] })
  await highlight(7.9, tea, "the adoration of the beautiful among the sordid facts of everyday existence", "The whole book in one line.")
  await on(7)
  const quote = await write("# A line to keep\n\n> We shape our tools, and then our tools shape us.\n\nHeard on a walk. Find out who said it first.", { folderId: reading })
  const webb = await save("webb", { folderId: reading })
  await on(6)
  await save("cherry-and-maples", { folderId: art })
  await keep("mishima", japan, ["japan", "print"])
  await on(5)
  await ask("PATCH", `/items/${quote}`, { addTags: ["quotes"], reason: "Your other notes have a tag, so this one can be found too." }, theAgent)
  await ask("POST", "/items/bulk", { ids: [waterfall], folderId: reading, reason: "It was the only page left without a folder from last month." }, theAgent)
  await save("kintsugi", { folderId: design })
  await on(4)
  await save("water-lilies", { folderId: art })
  const kyotoPlan = await write("# Kyoto, in spring\n\n- **Ryōan-ji** at opening time, before the buses\n- One tea house, no plans after it\n- Find a kintsugi class that takes beginners\n- Leave a day with nothing in it", { folderId: japan, tags: ["trip", "japan"] })
  await on(3)
  await save("earthrise", { folderId: photography })
  const lamp = await keep("lamp-shade", design, ["craft", "light"])
  await on(2)
  await save("ryoan-ji", { folderId: japan })
  await save("paris-street", { folderId: art })
  const pavilion = await save("barcelona-pavilion", { folderId: architecture })
  await on(1)
  await save("great-wave", { folderId: art })
  if (welcome) await write("# Welcome\n\nThis is a demo library. Everything in it works: search, tags, folders, highlights and undo. Change what you like, and it all comes back when you reload.\n\nTo see what an AI agent changed, and why, open **Settings › Activity**.", { tags: ["aruvi"] })

  await ask("POST", "/items/bulk", { ids: [plan, kyotoPlan, lamp], pinned: true })
  await ask("POST", "/items/bulk", { ids: [webb, sqlite, pavilion, tea], readLater: true })
  await ask("POST", "/items/bulk", { ids: [bread], archived: true })
  await on(0.1)
}
