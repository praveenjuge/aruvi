import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../../components/Icons.ts"
import { sizeText } from "../../components/Size.ts"
import { YourData } from "../../components/YourData.ts"
import { AppRoute } from "../../routes.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { GetStorage } from "../../services/Library.ts"
import { strings } from "../../strings.ts"

const t = strings.settings

/** How much the library takes up, and bringing it in, taking it out, or deleting it. */
export const DataSettings = Html.component({
  name: "DataSettings",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
  queries: { storage: { query: GetStorage, args: () => ({}) } }
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.class("stack").children(
      h.section.class("card-section").attr("aria-labelledby", "storage-title").children(
        h.div.class("section-intro").children(
          h.h2.id("storage-title").children(t.storage),
          h.p.class("setting-hint").children(t.storageHint)
        ),
        AsyncResult.match(h.queries.storage, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) => {
            const parts = [
              { key: "items", label: t.storageItems, count: value.items.count, bytes: value.items.bytes },
              { key: "files", label: t.storageFiles, count: value.files.count, bytes: value.files.bytes },
              { key: "snapshots", label: t.storageSnapshots, count: value.snapshots.count, bytes: value.snapshots.bytes },
              { key: "text", label: t.storageText, count: value.text.count, bytes: value.text.bytes },
              { key: "index", label: t.storageIndex, count: null, bytes: value.searchIndex }
            ].filter((part) => part.key !== "index" || part.bytes > 0)
            return h.div.class("storage").children(
              h.div.class("storage-total").children(
                h.strong(sizeText(value.total)),
                h.span.class("storage-where").children(
                  icon(h, "database"),
                  h.span(t.storageWhere)
                )
              ),
              value.room.limit !== null && (value.room.used >= value.room.limit
                ? h.p.class("notice").attr("role", "status").children(t.roomFull(sizeText(value.room.limit)))
                : h.p.class("setting-hint").children(t.room(sizeText(value.room.used), sizeText(value.room.limit)))),
              // A bar split by what takes the room. The list under it says the same in words.
              h.div.class("storage-bar").attr("aria-hidden", "true").children(
                parts.filter((part) => part.bytes > 0).map((part) =>
                  h.span.key(part.key).class("storage-segment", `storage-${part.key}`)
                    .style({ flexGrow: String(value.total === 0 ? 0 : part.bytes / value.total) })
                )
              ),
              h.dl.class("storage-list").children(
                parts.map((part) =>
                  h.div.key(part.key).class("storage-row").children(
                    h.dt(h.span.class("storage-dot", `storage-${part.key}`), part.label),
                    h.dd(part.count === null ? sizeText(part.bytes) : t.countWithSize(part.count, sizeText(part.bytes)))
                  )
                ),
                value.trash.count > 0 && h.div.key("trash").class("storage-row").children(
                  h.dt(h.span.class("storage-dot"), t.storageTrash),
                  h.dd(h.a.attr("href", AppRoute.Trash.href()).children(t.countWithSize(value.trash.count, sizeText(value.trash.bytes))))
                )
              )
            )
          }
        })
      ),
      YourData(h, {})
    )
}).pipe(Component.provide(GetStorage.layer.pipe(Layer.provide(ApiClient.layer))))
