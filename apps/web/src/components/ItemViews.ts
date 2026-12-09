import { type Item, readingMinutes } from "@aruvi/api/domain/Item"
import { fileUrl, hostOf } from "@aruvi/api/urls"
import type { Html } from "effect/ui/html"
import { AppRoute } from "../routes.ts"
import { strings } from "../strings.ts"
import { icon, type IconName } from "./Icons.ts"
import { timeView } from "./Time.ts"

export { fileUrl }

export const typeIcon: Record<Item["type"], IconName> = {
  link: "link",
  note: "note",
  image: "image",
  pdf: "fileText"
}

const typeLabel = strings.item.types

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

/** The site's icon, or the item type's icon when there isn't one. */
export const favicon = <M>(h: Html.H<M>, item: Item) =>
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
    : item.brokenAt !== null
    ? h.span.class("status", "status-failed").attr("title", strings.library.brokenHint).children(strings.library.broken)
    : null

/** About how long a page takes to read, for links with extracted text. */
const readingTime = <M>(h: Html.H<M>, item: Item) => {
  const minutes = item.type === "link" ? readingMinutes(item.wordCount) : null
  return minutes === null ? null : h.span.class("reading-time").children(strings.library.minutes(minutes))
}

/** A link's cover: the one chosen for it, else the page's share image. */
export const coverOf = (item: Item) => item.coverUrl ?? item.previewImageUrl

/** The item's picture: its own image, its cover, or nothing. */
const pictureOf = (item: Item) => {
  if (item.type === "image" && item.file !== null) return { src: fileUrl(item.file.id), remote: false }
  const cover = coverOf(item)
  return cover === null ? null : { src: cover, remote: !cover.startsWith("/") }
}

const picture = <M>(h: Html.H<M>, src: { src: string; remote: boolean }, alt = "") =>
  h.img.attrs({ src: src.src, alt, loading: "lazy", decoding: "async", ...(src.remote ? { referrerpolicy: "no-referrer" } : {}) })

/** A small mark for items waiting in Read later. */
const laterMark = <M>(h: Html.H<M>, item: Item) =>
  item.readLaterAt !== null && item.state === "active" &&
  h.span.class("later-mark").attrs({ title: strings.library.later, "aria-label": strings.library.later, role: "img" }).children(icon(h, "later"))

/** A small mark for pinned items. */
const pinMark = <M>(h: Html.H<M>, item: Item) =>
  item.pinnedAt !== null &&
  h.span.class("pin-mark").attrs({ title: strings.library.pinned, "aria-label": strings.library.pinned, role: "img" }).children(icon(h, "pin"))

const titleLink = <M>(h: Html.H<M>, item: Item, className: string) =>
  h.h3.class(className).children(h.a.attr("href", AppRoute.Item.href({ params: { id: item.id } })).children(itemTitle(item)))

/** A grid card: the picture (or the note, or the site's icon), then title, a line of text, and where it's from. */
export const itemCard = <M>(h: Html.H<M>, item: Item) => {
  const site = siteOf(item)
  const image = pictureOf(item)
  const text = item.type === "note" ? "" : blurb(item)
  return h.article.class("card").children(
    h.div.class("card-media").children(
      image !== null
        // A saved image says what it shows, from its AI summary; a cover is decoration.
        ? picture(h, image, item.type === "image" ? item.summary ?? "" : "")
        : item.type === "note"
        ? h.p.class("card-note").children(blurb(item))
        : h.span.class("card-placeholder").children(
          item.faviconUrl === null
            ? icon(h, typeIcon[item.type])
            : h.img.class("favicon-large").attrs({
              src: item.faviconUrl,
              alt: "",
              width: "36",
              height: "36",
              loading: "lazy",
              referrerpolicy: "no-referrer",
              decoding: "async"
            })
        )
    ),
    h.div.class("card-body").children(
      titleLink(h, item, "card-title"),
      text !== "" && h.p.class("card-text").children(text),
      h.div.class("card-foot").children(
        h.p.class("meta").children(
          favicon(h, item),
          h.span.class("site").children(site ?? typeLabel[item.type]),
          readingTime(h, item),
          status(h, item)
        ),
        pinMark(h, item),
        laterMark(h, item)
      )
    )
  )
}

/** A list row: a small picture or icon, title, where it's from and a line of text, then tags and when it was saved. */
export const itemRow = <M>(h: Html.H<M>, item: Item) => {
  const site = siteOf(item)
  const text = blurb(item)
  const image = pictureOf(item)
  return h.article.class("row").children(
    h.span.class("row-thumb").children(image !== null ? picture(h, image) : favicon(h, item)),
    h.div.class("row-main").children(
      titleLink(h, item, "row-title"),
      h.p.class("meta").children(
        h.span.class("site").children(site ?? typeLabel[item.type]),
        readingTime(h, item),
        text !== "" && h.span.class("row-summary").children(text),
        status(h, item)
      )
    ),
    h.div.class("row-end").children(
      tagList(h, item, 2),
      laterMark(h, item),
      h.span.class("row-date").children(timeView(h, item.savedAt))
    )
  )
}
