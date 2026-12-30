import { siteKey } from "@aruvi/api/urls"
import { Effect } from "effect"
import { day, facts, link, Oembed, paragraphs, type Site } from "./Site.ts"

export const vimeo: Site = (url, t) => {
  if (siteKey(url.hostname) !== "vimeo.com" || !/^\/(?:channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?\d+/.test(url.pathname)) return undefined
  return t.json(Oembed, `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url.href)}`).pipe(Effect.map((video) => ({
    title: video.title ?? url.href,
    siteName: "Vimeo",
    imageUrl: video.thumbnail_url?.replace(/_\d+x\d+(?=\?|$)/, ""),
    html: facts(
      video.author_name && `by ${link(video.author_url, video.author_name)}`,
      day(video.upload_date?.replace(" ", "T")),
      video.duration ? `${Math.round(video.duration / 60)} min` : undefined
    ) + paragraphs(video.description ?? ""),
    base: url.href
  })))
}
