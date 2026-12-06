import { type Item, readingMinutes } from "@aruvi/api/domain/Item"
import { hostOf } from "@aruvi/api/urls"
import type { Html } from "effect/ui/html"
import { AppRoute } from "../routes.ts"
import { strings } from "../strings.ts"
import { icon, type IconName } from "./Icons.ts"

/** Where the browser loads an item's stored file from. */
export const fileUrl = (fileId: string) => `/api/v1/files/${encodeURIComponent(fileId)}`

const typeIcon: Record<Item["type"], IconName> = {
  link: "link",
  note: "note",
  image: "image",
  pdf: "fileText"
}

/** The name to show for an item: its title, else its address, else "Untitled". */
export const itemTitle = (item: Pick<Item, "title" | "url">) => item.title.trim() || item.url || strings.library.untitled

export const siteOf = (item: Pick<Item, "siteName" | "url">) => {
  if (item.siteName) return item.siteName
  return item.url === null ? null : hostOf(item.url) ?? null
}

/** A note's text without a first line that only repeats its title. */
const noteWithoutTitle = (item: Item) => {
  const [first, ...rest] = item.note.trim().split("\n")
  return first !== undefined && first.replace(/^#+\s*/, "").trim() === item.title.trim() ? rest.join("\n") : item.note
}

/** A short line under the title: the summary, else the start of the note. */
const blurb = (item: Item) => {
  const text = item.summary ?? noteWithoutTitle(item).replace(/[#*_>`[\]]/g, "").replace(/\s+/g, " ").trim()
  return text.length > 220 ? `${text.slice(0, 217)}…` : text
}

const tagList = <M>(h: Html.H<M>, item: Item, limit: number) =>
  item.tags.length === 0
    ? null
    : h.ul.class("tag-list").attr("aria-label", strings.library.tags).children(
      item.tags.slice(0, limit).map((tag) =>
        h.li.key(tag.name).class("tag", tag.addedBy === "ai" ? "tag-ai" : "tag-person").children(tag.name)
      )
    )

const favicon = <M>(h: Html.H<M>, item: Item) =>
  item.faviconUrl === null
    ? h.span.class("favicon", "favicon-fallback").children(icon(h, typeIcon[item.type]))
    : h.img.class("favicon").attrs({
      src: item.faviconUrl,
      alt: "",
      width: "16",
      height: "16",
      loading: "lazy",
      referrerpolicy: "no-referrer",
      decoding: "async"
    })

const status = <M>(h: Html.H<M>, item: Item) =>
  item.fetchStatus === "pending"
    ? h.span.class("status").children(strings.library.fetching)
    : item.fetchStatus === "failed"
    ? h.span.class("status", "status-failed").attr("title", item.fetchError ?? "").children(strings.library.fetchFailed)
    : null

/** About how long a page takes to read, for links with extracted text. */
const readingTime = <M>(h: Html.H<M>, item: Item) => {
  const minutes = item.type === "link" ? readingMinutes(item.wordCount) : null
  return minutes === null ? null : h.span.class("reading-time").children(strings.library.minutes(minutes))
}

/** A grid card: the share image (or the site's icon), title, site and tags. */
export const itemCard = <M>(h: Html.H<M>, item: Item) => {
  const site = siteOf(item)
  return h.article.class("card").children(
    h.div.class("card-media").children(
      item.type === "image" && item.file !== null
        ? h.img.attrs({ src: fileUrl(item.file.id), alt: "", loading: "lazy", decoding: "async" })
        : item.previewImageUrl !== null
        ? h.img.attrs({
          src: item.previewImageUrl,
          alt: "",
          loading: "lazy",
          referrerpolicy: "no-referrer",
          decoding: "async"
        })
        : item.type === "note"
        ? h.p.class("card-note").children(blurb(item))
        : h.span.class("card-placeholder").children(
          item.faviconUrl === null
            ? icon(h, typeIcon[item.type], "icon icon-large")
            : h.img.class("favicon-large").attrs({ src: item.faviconUrl, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
        )
    ),
    h.div.class("card-body").children(
      h.h3.class("card-title").children(
        h.a.attr("href", AppRoute.Item.href({ params: { id: item.id } })).children(itemTitle(item))
      ),
      // Where it's from, and only a status when something is happening or went wrong.
      (site !== null || item.fetchStatus === "pending" || item.fetchStatus === "failed") && h.p.class("meta").children(
        site !== null && [favicon(h, item), h.span.class("site").children(site)],
        readingTime(h, item),
        status(h, item)
      ),
      tagList(h, item, 3)
    )
  )
}

/** A list row: icon, title, site and summary. */
export const itemRow = <M>(h: Html.H<M>, item: Item) => {
  const site = siteOf(item)
  const text = blurb(item)
  return h.article.class("row").children(
    favicon(h, item),
    h.div.class("row-main").children(
      h.h3.class("row-title").children(
        h.a.attr("href", AppRoute.Item.href({ params: { id: item.id } })).children(itemTitle(item))
      ),
      h.p.class("meta").children(
        site !== null && h.span.class("site").children(site),
        readingTime(h, item),
        text !== "" && h.span.class("row-summary").children(text),
        status(h, item)
      )
    ),
    tagList(h, item, 3)
  )
}
