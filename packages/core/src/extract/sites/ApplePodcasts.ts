import { Effect, Schema } from "effect"
import { day, esc, facts, link, opt, paragraphs, type Site, unavailable } from "./Site.ts"

const ItunesLookup = Schema.Struct({
  results: Schema.Array(Schema.Struct({
    wrapperType: opt(Schema.String),
    kind: opt(Schema.String),
    trackId: opt(Schema.Finite),
    trackName: opt(Schema.String),
    collectionName: opt(Schema.String),
    artistName: opt(Schema.String),
    description: opt(Schema.String),
    releaseDate: opt(Schema.String),
    trackTimeMillis: opt(Schema.Finite),
    artworkUrl600: opt(Schema.String),
    genres: opt(Schema.Array(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])))
  }))
})

export const applePodcasts: Site = (url, t) => {
  if (url.hostname !== "podcasts.apple.com") return undefined
  const show = /\/id(\d+)/.exec(url.pathname)?.[1]
  if (show === undefined) return undefined
  const episode = url.searchParams.get("i")
  return t.json(ItunesLookup, `https://itunes.apple.com/lookup?id=${show}&entity=podcastEpisode&limit=200`).pipe(Effect.flatMap(({ results }) => {
    const podcast = results.find((result) => result.wrapperType === "track")
    if (podcast === undefined) return Effect.fail(unavailable())
    const episodes = results.filter((result) => result.wrapperType === "podcastEpisode")
    if (episode !== null) {
      const found = episodes.find((result) => String(result.trackId) === episode)
      if (found === undefined) return Effect.fail(unavailable())
      return Effect.succeed({
        title: found.trackName ?? podcast.collectionName ?? "Podcast episode",
        siteName: "Apple Podcasts",
        imageUrl: found.artworkUrl600 ?? podcast.artworkUrl600,
        html: facts(
          podcast.collectionName && link(`https://podcasts.apple.com/podcast/id${show}`, podcast.collectionName),
          day(found.releaseDate),
          found.trackTimeMillis ? `${Math.round(found.trackTimeMillis / 60000)} min` : undefined
        ) + paragraphs(found.description ?? ""),
        base: url.href
      })
    }
    return Effect.succeed({
      title: podcast.collectionName ?? podcast.trackName ?? "Podcast",
      siteName: "Apple Podcasts",
      imageUrl: podcast.artworkUrl600,
      html: [
        facts(podcast.artistName && esc(podcast.artistName), podcast.genres?.map((g) => esc(typeof g === "string" ? g : g.name)).filter((g) => g !== "Podcasts").join(", ")),
        episodes.length === 0 ? "" : "<h2>Recent episodes</h2>",
        ...episodes.slice(0, 10).map((item) =>
          `<h3>${esc(item.trackName ?? "")}</h3>${facts(day(item.releaseDate))}${paragraphs((item.description ?? "").slice(0, 600))}`
        )
      ].join(""),
      base: url.href
    })
  }))
}
