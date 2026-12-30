import { ActivityActor, type ActivityEntry } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { segmented } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { icon, type IconName } from "../../components/Icons.ts"
import { dayName, timeOfDay } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { RedoChange, UndoChange } from "../../services/Commands.ts"
import { ListActivity } from "../../services/Library.ts"
import { strings } from "../../strings.ts"
import { loaded, settingsPage } from "./Parts.ts"

const t = strings.activity

const By = Schema.NullOr(ActivityActor)

const ActivityMessage = UiSchema.TaggedEnum({
  PickedBy: { by: By },
  ClickedUndo: { id: Schema.String },
  ClickedRedo: { id: Schema.String },
  ClickedOlder: {}
})
type ActivityMessage = typeof ActivityMessage.Type

const actors: Record<ActivityActor, { readonly icon: IconName; readonly name: string }> = {
  person: { icon: "user", name: t.you },
  agent: { icon: "bot", name: t.agent },
  system: { icon: "clock", name: t.system }
}

const filters = [
  { value: "all", label: t.all },
  { value: "person", label: t.you },
  { value: "agent", label: t.agents },
  { value: "system", label: t.system }
] as const

export const ActivitySettings = Html.component({
  name: "ActivitySettings",
  model: Schema.Struct({ by: By }),
  message: ActivityMessage,
  queries: { log: { query: ListActivity, args: ({ model }) => ({ by: model.by }) } }
}).make({
  init: () => ({ by: null }),
  update: {
    PickedBy: ($, { by }) => $.evolve({ by }),
    ClickedUndo: ($, { id }) => $.run(UndoChange.make({ activityId: id })),
    ClickedRedo: ($, { id }) => $.run(RedoChange.make({ activityId: id })),
    ClickedOlder: ($) => $.loadMore("log")
  },
  view: (h, model) =>
    settingsPage(
      h,
      "activity",
      null,
      h.div.class("activity-days").children(
        h.div.class("segmented-line").children(segmented(h, {
          key: "by",
          label: t.by,
          value: model.by ?? "all",
          options: filters,
          onPick: (by) => by === null ? undefined : ActivityMessage.PickedBy({ by: by === "all" ? null : by })
        })),
        loaded(h, h.queries.log, ({ items, more }) =>
          items.length === 0
            ? h.div.class("settings-card").children(emptyState(h, { icon: "activity", title: t.empty, hint: t.emptyHint }))
            : h.div.class("activity-days").children(
              [...Map.groupBy(items, (entry) => dayName(entry.createdAt))].map(([day, entries]) =>
                h.section.key(day).class("activity-day").attr("aria-label", day).children(
                  h.h2(day),
                  h.ol.class("settings-card").children(entries.map((entry) => entryView(h, entry)))
                )
              ),
              more._tag === "Available" &&
                h.div.key("older").class("load-older").children(
                  h.button.class("button").attr("type", "button").on("click", ActivityMessage.ClickedOlder()).children(t.older)
                )
            ))
      )
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(ListActivity.layer, UndoChange.layer, RedoChange.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)

const entryView = (h: Html.H<ActivityMessage>, entry: ActivityEntry) =>
  h.li.key(entry.id).class("setting-row", entry.undoneAt !== null && "undone").children(
    h.span.class("row-icon", entry.actorKind === "agent" && "accent").attr("title", entry.source).children(icon(h, actors[entry.actorKind].icon)),
    h.div.class("setting-text").children(
      h.span.class("setting-title").children(entry.summary),
      h.span.class("setting-hint").children(
        entry.actorKind === "person" ? t.you : entry.clientName ?? actors[entry.actorKind].name,
        " · ",
        timeOfDay(h, entry.createdAt),
        entry.undoneAt !== null && [" · ", t.undone, " ", timeOfDay(h, entry.undoneAt)],
        entry.reason !== null && [" · ", h.span.class("visually-hidden").children(t.reason), `“${entry.reason}”`]
      )
    ),
    entry.canUndo && h.button.class("button", "icon-on-phone").attrs({ type: "button", "aria-label": `${strings.changes.undo}: ${entry.summary}` })
      .on("click", ActivityMessage.ClickedUndo({ id: entry.id })).children(icon(h, "undo"), h.span.class("not-on-phone").children(strings.changes.undo)),
    entry.canRedo && h.button.class("button", "icon-on-phone").attrs({ type: "button", "aria-label": `${strings.changes.redo}: ${entry.summary}` })
      .on("click", ActivityMessage.ClickedRedo({ id: entry.id })).children(icon(h, "redo"), h.span.class("not-on-phone").children(strings.changes.redo))
  )
