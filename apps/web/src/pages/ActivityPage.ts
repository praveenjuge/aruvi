import type { ActivityEntry } from "@aruvi/core/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../components/Icons.ts"
import { timeView } from "../components/Time.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { UndoChange } from "../services/Commands.ts"
import { ListActivity } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.activity

const ActivityMessage = UiSchema.TaggedEnum({
  ClickedUndo: { id: Schema.String },
  ClickedLoadMore: {}
})
type ActivityMessage = typeof ActivityMessage.Type

export const ActivityPage = Html.component({
  name: "ActivityPage",
  model: Schema.Null,
  message: ActivityMessage,
  queries: { log: { query: ListActivity, args: () => ({}) } }
}).make({
  init: () => null,
  update: ($, message) =>
    ActivityMessage.match(message, {
      ClickedUndo: ({ id }) => $.run(UndoChange.make({ activityId: id })),
      ClickedLoadMore: () => $.loadMore("log")
    }),
  head: () => [Head.title(t.title)],
  view: (h) =>
    h.section.class("page").children(
      h.header.class("page-header").children(h.h1(t.title), h.p.class("muted").children(t.intro)),
      AsyncResult.match(h.queries.log, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").attr("role", "alert").children(strings.errors.generic),
        onSuccess: ({ value }) =>
          value.items.length === 0
            ? h.p.class("empty").children(t.empty)
            : h.div(
              h.ol.class("activity-list").children(value.items.map((entry) => entryView(h, entry))),
              value.more._tag === "Available" &&
                h.button.class("button").attr("type", "button").on("click", ActivityMessage.ClickedLoadMore()).children(strings.library.loadMore)
            )
      })
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(ListActivity.layer, UndoChange.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)

const entryView = (h: Html.H<ActivityMessage>, entry: ActivityEntry) =>
  h.li.key(entry.id).class("activity", entry.undoneAt !== null ? "undone" : "").children(
    h.span.class("actor", `actor-${entry.actorKind}`).attr("title", entry.source).children(
      icon(h, entry.actorKind === "agent" ? "bot" : entry.actorKind === "system" ? "clock" : "users")
    ),
    h.div.class("activity-main").children(
      h.p.class("activity-summary").children(entry.summary),
      h.p.class("meta").children(
        entry.actorKind === "agent" ? entry.clientName ?? t.agent : entry.actorKind === "system" ? t.system : t.you,
        " · ",
        timeView(h, entry.createdAt),
        entry.undoneAt !== null && ` · ${t.undone}`
      ),
      entry.reason !== null && h.p.class("reason").children(h.span.class("visually-hidden").children(t.reason), `“${entry.reason}”`)
    ),
    entry.canUndo && h.button.class("button", "small").attr("type", "button")
      .on("click", ActivityMessage.ClickedUndo({ id: entry.id })).children(icon(h, "undo"), strings.changes.undo)
  )
