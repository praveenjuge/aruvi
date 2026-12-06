import { findUrl } from "@aruvi/api/urls"
import { Layer, Schema } from "effect"
import { Command, Component, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { appBar } from "../components/AppBar.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { SaveLink, SaveNote } from "../services/Commands.ts"
import { strings } from "../strings.ts"

const AppNavigation = Router.navigable(AppRoute)
const t = strings.share

const ShareMessage = UiSchema.TaggedEnum({ Saved: { id: Schema.NullOr(Schema.String) } })

const Status = Schema.Literals(["saving", "failed", "empty"])

/**
 * What the share sheet sent: a link when there's one in the address or the
 * text, otherwise the text as a note.
 */
const sharedContent = (search: { url?: string | undefined; text?: string | undefined; title?: string | undefined }) => {
  const url = findUrl(search.url ?? "") ?? findUrl(search.text ?? "")
  if (url !== undefined) return { _tag: "Link" as const, url }
  const title = search.title?.trim() ?? ""
  const note = search.text?.trim() ?? ""
  return title === "" && note === "" ? { _tag: "Empty" as const } : { _tag: "Note" as const, title, note }
}

/**
 * Saves what another app shared through the installed web app, then opens it.
 * The change gets the usual toast with Undo.
 */
export const SharePage = Html.component({
  name: "SharePage",
  props: Schema.Struct({
    url: Schema.optional(Schema.String),
    text: Schema.optional(Schema.String),
    title: Schema.optional(Schema.String)
  }),
  model: Schema.Struct({ status: Status }),
  message: ShareMessage
}).make({
  init: ($) => {
    const content = sharedContent($.props)
    const saved = (id: string | null) => ShareMessage.Saved({ id })
    switch (content._tag) {
      case "Empty":
        return { status: "empty" as const }
      case "Link":
        return $.set({ status: "saving" }).run(SaveLink.make({ url: content.url, folderId: null }).pipe(Command.map(saved)))
      case "Note":
        return $.set({ status: "saving" }).run(
          SaveNote.make({ title: content.title, note: content.note, folderId: null }).pipe(Command.map(saved))
        )
    }
  },
  update: {
    Saved: ($, { id }) =>
      id === null
        ? $.evolve({ status: "failed" })
        : $.run(AppNavigation.Item.replace({ params: { id }, search: {} }).pipe(Command.asNoop))
  },
  view: (h, model) =>
    h.div.class("screen").attr("aria-busy", `${model.status === "saving"}`).children(
      appBar(h, { title: model.status === "saving" ? t.saving : model.status === "failed" ? t.failed : t.empty }),
      model.status !== "saving" && h.section.class("page").children(h.a.attr("href", AppRoute.Library.href()).children(strings.notFound.back))
    )
}).pipe(
  Component.provide(Layer.mergeAll(SaveLink.layer, SaveNote.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer)))
)
