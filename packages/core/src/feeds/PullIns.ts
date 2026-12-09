import { Option, Schema } from "effect"
import { decodeText, type FeedEntry, type ParsedFeed } from "./Parse.ts"

/**
 * Other places people save things, followed like feeds: GitHub stars and
 * Hacker News favourites. Each is read from a public page or API, so it needs
 * no sign-in. What they answer is untrusted, like any feed.
 */
export interface PullIn {
  /** The address the feed is kept under, the same however it was typed. */
  readonly url: string
  /** What's fetched to read it. */
  readonly fetchUrl: string
  readonly accept: string
  readonly parse: (text: string) => ParsedFeed | undefined
}

const GithubStar = Schema.Struct({
  full_name: Schema.String,
  html_url: Schema.String,
  description: Schema.optional(Schema.NullOr(Schema.String))
})
const decodeStars = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)))
const decodeStar = Schema.decodeUnknownOption(GithubStar)

const githubUser = /^[a-z\d](?:[a-z\d-]{0,38})$/i

const githubStars = (user: string): PullIn => ({
  url: `https://github.com/${user}?tab=stars`,
  // Newest stars first; a hundred covers far more than anyone stars in an hour.
  fetchUrl: `https://api.github.com/users/${user}/starred?per_page=100`,
  accept: "application/vnd.github+json",
  parse: (text) =>
    decodeStars(text).pipe(
      Option.map((rows) => ({
        title: `GitHub stars of ${user}`,
        entries: rows.flatMap((row): Array<FeedEntry> =>
          Option.match(decodeStar(row), {
            onNone: () => [],
            onSome: (repo) => repo.html_url.startsWith("https://github.com/") ? [{ key: repo.full_name, url: repo.html_url, title: repo.full_name }] : []
          })
        )
      })),
      Option.getOrUndefined
    )
})

const hnUser = /^[a-z\d_-]{2,15}$/i

/** Each story on a Hacker News list page: its id and its title link. Ask HN and other posts link to their own page. */
const hnStory = /<tr class=['"]athing[^'"]*['"][^>]*\bid=['"](\d+)['"][\s\S]*?<span class=['"]titleline['"]>\s*<a href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/g

const hnFavourites = (user: string): PullIn => ({
  url: `https://news.ycombinator.com/favorites?id=${user}`,
  fetchUrl: `https://news.ycombinator.com/favorites?id=${user}`,
  accept: "text/html",
  parse: (text) => {
    if (!/hnmain/.test(text)) return undefined
    const entries: Array<FeedEntry> = []
    for (const match of text.matchAll(hnStory)) {
      const href = decodeText(match[2]!)
      let url: string
      try {
        url = new URL(href, "https://news.ycombinator.com/").toString()
      } catch {
        continue
      }
      if (!/^https?:/.test(url)) continue
      entries.push({ key: match[1]!, url, title: decodeText(match[3]!) })
    }
    return { title: `Hacker News favourites of ${user}`, entries }
  }
})

/** The pull-in an address stands for, such as `github.com/ada?tab=stars`, or nothing when it's an ordinary site or feed. */
export const pullInFor = (address: string): PullIn | undefined => {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return undefined
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase()
  const parts = url.pathname.split("/").filter((part) => part !== "")
  if (host === "github.com") {
    // github.com/stars/ada, or github.com/ada?tab=stars
    const user = parts[0] === "stars" && parts.length === 2 ? parts[1] : parts.length === 1 && url.searchParams.get("tab") === "stars" ? parts[0] : undefined
    return user !== undefined && githubUser.test(user) ? githubStars(user) : undefined
  }
  if (host === "news.ycombinator.com" && parts[0] === "favorites") {
    const user = url.searchParams.get("id") ?? ""
    return hnUser.test(user) ? hnFavourites(user) : undefined
  }
  return undefined
}
