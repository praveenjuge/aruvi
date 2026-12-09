import type { ActivityEntry } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { emptyState } from "../../components/EmptyState.ts"
import { icon } from "../../components/Icons.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { RedoChange, UndoChange } from "../../services/Commands.ts"
import { ListActivity } from "../../services/Library.ts"
import { strings } from "../../strings.ts"

const t = strings.activity

const ActivityMessage = UiSchema.TaggedEnum({
  ClickedUndo: { id: Schema.String },
  ClickedRedo: { id: Schema.String },
  ClickedLoadMore: {}
})
type ActivityMessage = typeof ActivityMessage.Type

/** Every change to the library, by you, agents or Aruvi, with Undo where it still applies. */
export const ActivitySettings = Html.component({
  name: "ActivitySettings",
  model: Schema.Null,
  message: ActivityMessage,
  queries: { log: { query: ListActivity, args: () => ({}) } }
}).make({
  init: () => null,
  update: ($, message) =>
    ActivityMessage.match(message, {
      ClickedUndo: ({ id }) => $.run(UndoChange.make({ activityId: id })),
      ClickedRedo: ({ id }) => $.run(RedoChange.make({ activityId: id })),
      ClickedLoadMore: () => $.loadMore("log")
    }),
  view: (h) =>
    h.div.class("stack").children(
      AsyncResult.match(h.queries.log, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").attr("role", "alert").children(strings.errors.generic),
        onSuccess: ({ value }) =>
          value.items.length === 0
            ? emptyState(h, { icon: "activity", title: t.empty, hint: t.emptyHint })
            : h.div.class("card-section", "flush").children(
              h.ol.class("activity-list").children(value.items.map((entry) => entryView(h, entry))),
              value.more._tag === "Available" &&
                h.div.class("load-more").children(
                  h.button.class("button", "small").attr("type", "button").on("click", ActivityMessage.ClickedLoadMore()).children(strings.library.loadMore)
                )
            )
      })
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(ListActivity.layer, UndoChange.layer, RedoChange.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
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
        h.span(entry.actorKind === "agent" ? entry.clientName ?? t.agent : entry.actorKind === "system" ? entry.clientName ?? t.system : t.you),
        h.span.class("reading-time").children(timeView(h, entry.createdAt)),
        entry.undoneAt !== null && h.span.class("status").children(t.undone, " ", timeView(h, entry.undoneAt))
      ),
      entry.reason !== null && h.p.class("reason").children(h.span.class("visually-hidden").children(t.reason), `“${entry.reason}”`)
    ),
    entry.canUndo && h.button.class("button", "small").attr("type", "button")
      .on("click", ActivityMessage.ClickedUndo({ id: entry.id })).children(icon(h, "undo"), strings.changes.undo),
    entry.canRedo && h.button.class("button", "small").attr("type", "button")
      .on("click", ActivityMessage.ClickedRedo({ id: entry.id })).children(icon(h, "redo"), strings.changes.redo)
  )
