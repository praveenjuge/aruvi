import { type PageName, pages } from "./pages.ts"

export const feedUrl = "https://wander.example.com/feed.xml"
const entries: ReadonlyArray<PageName> = ["stepwell", "memex"]

/** A made-up newsletter the demo follows. */
export const feedAt = (url: string) =>
  url !== feedUrl ? undefined : `<rss version="2.0"><channel><title>The Weekly Wander</title>${
    entries.map((name) => `<item><title>${pages[name].title}</title><link>${pages[name].url}</link></item>`).join("")
  }</channel></rss>`
