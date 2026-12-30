import { HighlightPage, Item } from "@aruvi/api/domain/Item"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Head, Query, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { appBar } from "../components/AppBar.ts"
import { emptyState } from "../components/EmptyState.ts"
import { icon } from "../components/Icons.ts"
import { favicon, itemTitle, picture, pictureOf, siteOf, typeMark } from "../components/ItemViews.ts"
import { loading } from "../components/Loading.ts"
import { timeView } from "../components/Time.ts"
import { ViewMenu } from "../components/ViewMenu.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { TrashItems, UpdateItems } from "../services/Commands.ts"
import { strings } from "../strings.ts"

const t = strings.shuffle

class ShuffleItem extends Query.Service<ShuffleItem>()("aruvi/ShuffleItem", {
  args: { round: Schema.Finite },
  success: Schema.Struct({ items: Schema.Array(Item), left: Schema.Finite }),
  staleTime: "1 hour"
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*() {
    const api = yield* ApiClient
    return yield* api.items.shuffle({ query: { limit: 1 } }).pipe(Effect.orDie)
  }))
}

class ShuffleHighlight extends Query.Service<ShuffleHighlight>()("aruvi/ShuffleHighlight", {
  args: { round: Schema.Finite },
  success: HighlightPage,
  staleTime: "1 hour"
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*() {
    const api = yield* ApiClient
    return yield* api.highlights.list({ query: { order: "random", limit: 1 } }).pipe(Effect.orDie)
  }))
}

class KeepItem extends Command.Service<KeepItem>()("aruvi/KeepItem", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    const reactivity = yield* Reactivity.Reactivity
    return ({ id }) =>
      api.items.keep({ payload: { ids: [id] } }).pipe(
        Effect.andThen(reactivity.invalidate(["items"])),
        Effect.catch(() => changes.notify(strings.errors.generic, "error"))
      )
  }))
}

const Mode = Schema.Literals(["items", "highlights"])

const ShuffleMessage = UiSchema.TaggedEnum({
  PickedMode: { mode: Mode },
  Pressed: { action: Schema.Literals(["keep", "later", "archive", "trash"]), id: Schema.String },
  Next: {}
})

export const ShufflePage = Html.component({
  name: "ShufflePage",
  model: Schema.Struct({ mode: Mode, round: Schema.Finite }),
  message: ShuffleMessage,
  queries: {
    item: { query: ShuffleItem, args: ({ model }) => model.mode === "items" ? { round: model.round } : undefined },
    highlight: { query: ShuffleHighlight, args: ({ model }) => model.mode === "highlights" ? { round: model.round } : undefined }
  }
}).make({
  init: () => ({ mode: "items" as const, round: 0 }),
  subscriptions: ({ model, queries }) => {
    const item = model.mode === "items" && AsyncResult.isSuccess(queries.item) ? queries.item.value.items[0] : undefined
    return [
      HtmlSubscription.shortcuts([
        { key: "s", message: ShuffleMessage.Next() },
        ...(item === undefined ? [] : [
          { key: "k", message: ShuffleMessage.Pressed({ action: "keep", id: item.id }) },
          { key: "l", message: ShuffleMessage.Pressed({ action: "later", id: item.id }) },
          { key: "a", message: ShuffleMessage.Pressed({ action: "archive", id: item.id }) },
          { key: "#", message: ShuffleMessage.Pressed({ action: "trash", id: item.id }) }
        ])
      ])
    ]
  },
  update: {
    PickedMode: ($, { mode }) => $.evolve({ mode, round: $.model.round + 1 }),
    Next: ($) => $.evolve({ round: $.model.round + 1 }),
    Pressed: ($, { action, id }) =>
      $.evolve({ round: $.model.round + 1 }).run(
        action === "keep"
          ? KeepItem.make({ id })
          : action === "trash"
          ? TrashItems.make({ ids: [id] }).pipe(Command.asNoop)
          : UpdateItems.make({ ids: [id], patch: action === "later" ? { readLater: true } : { archived: true } }).pipe(Command.asNoop)
      )
  },
  head: () => [Head.title(t.title)],
  view: (h, model) =>
    h.article.class("screen").children(
      appBar(h, {
        title: t.title,
        actions: [
          ViewMenu(h, {
            key: "view",
            props: {
              groups: [{
                name: "mode",
                label: t.show,
                value: model.mode,
                options: [{ value: "items", label: t.items, icon: "inbox" }, { value: "highlights", label: t.highlights, icon: "highlighter" }]
              }]
            },
            onEmit: {
              Picked: ({ value }) => ShuffleMessage.PickedMode({ mode: value === "highlights" ? "highlights" : "items" }),
              Chose: () => undefined
            }
          })
        ]
      }),
      h.section.class("shuffle").children(
        model.mode === "items"
          ? AsyncResult.match(h.queries.item, {
            onInitial: () => loading(h),
            onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
            onSuccess: ({ value }) => {
              const item = value.items[0]
              if (item === undefined) return emptyState(h, { icon: "shuffle", title: t.empty, hint: t.emptyHint })
              return [
                h.p.class("shuffle-left", "muted").children(t.left(value.left)),
                itemCard(h, item),
                h.div.class("shuffle-actions").children(
                  actionButton(h, t.keep, "K", ShuffleMessage.Pressed({ action: "keep", id: item.id }), "check"),
                  actionButton(h, strings.library.readLater, "L", ShuffleMessage.Pressed({ action: "later", id: item.id }), "later"),
                  actionButton(h, strings.library.archiveAction, "A", ShuffleMessage.Pressed({ action: "archive", id: item.id }), "archive"),
                  actionButton(h, strings.library.trashAction, "#", ShuffleMessage.Pressed({ action: "trash", id: item.id }), "trash")
                ),
                h.p.class("setting-hint", "shuffle-hint").children(t.hint)
              ]
            }
          })
          : AsyncResult.match(h.queries.highlight, {
            onInitial: () => loading(h),
            onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
            onSuccess: ({ value }) => {
              const highlight = value.highlights[0]
              if (highlight === undefined) return emptyState(h, { icon: "highlighter", title: t.noHighlights, hint: t.noHighlightsHint })
              return [
                h.figure.class("shuffle-card", "shuffle-quote").children(
                  h.blockquote.children(highlight.quote),
                  highlight.note !== "" && h.p.class("shuffle-note").children(highlight.note),
                  h.figcaption.children(
                    typeMark(h, highlight.item.type),
                    h.a.attr("href", AppRoute.Item.href({ params: { id: highlight.itemId } })).children(itemTitle(highlight.item))
                  )
                ),
                h.div.class("shuffle-actions").children(actionButton(h, t.another, "S", ShuffleMessage.Next(), "shuffle"))
              ]
            }
          })
      )
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(ShuffleItem.layer, ShuffleHighlight.layer, KeepItem.layer, UpdateItems.layer, TrashItems.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

type H = Html.H<typeof ShuffleMessage.Type>

const actionButton = (h: H, label: string, key: string, message: typeof ShuffleMessage.Type, name: Parameters<typeof icon>[1]) =>
  Button(h, { element: h.button.class("button").attr("aria-keyshortcuts", key === "#" ? "Shift+3" : key), onPress: message }).children(
    icon(h, name),
    label,
    h.kbd.class("keycap").attr("aria-hidden", "true").children(key)
  )

const itemCard = (h: H, item: Item) => {
  const site = siteOf(item)
  const text = item.summary ?? (item.note.trim() === "" ? null : item.note)
  const image = pictureOf(item)
  return h.div.class("shuffle-card").children(
    image !== null && h.div.class("shuffle-picture").children(picture(h, image)),
    h.p.class("shuffle-source", "muted").children(
      item.type === "link" && favicon(h, item),
      site,
      site !== null && " · ",
      t.saved,
      " ",
      timeView(h, item.savedAt)
    ),
    h.h2.class("shuffle-title").children(h.a.attr("href", AppRoute.Item.href({ params: { id: item.id } })).children(itemTitle(item))),
    text !== null && h.p.class("shuffle-text").children(text.length > 400 ? `${text.slice(0, 397)}…` : text)
  )
}
