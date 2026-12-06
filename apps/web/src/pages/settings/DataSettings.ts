import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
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
        h.h2.id("storage-title").children(t.storage),
        AsyncResult.match(h.queries.storage, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            h.dl.class("details").children(
              h.dt(t.storageTotal), h.dd(h.strong(sizeText(value.total))),
              h.dt(t.storageItems), h.dd(t.countWithSize(value.items.count, sizeText(value.items.bytes))),
              h.dt(t.storageFiles), h.dd(t.countWithSize(value.files.count, sizeText(value.files.bytes))),
              h.dt(t.storageText), h.dd(t.countWithSize(value.text.count, sizeText(value.text.bytes))),
              value.searchIndex > 0 && [h.dt(t.storageIndex), h.dd(sizeText(value.searchIndex))],
              value.trash.count > 0 && [
                h.dt(t.storageTrash),
                h.dd(h.a.attr("href", AppRoute.Trash.href()).children(t.countWithSize(value.trash.count, sizeText(value.trash.bytes))))
              ],
              h.dt(t.storageKept), h.dd(t.storageBackends[value.backend])
            )
        })
      ),
      YourData(h, {})
    )
}).pipe(Component.provide(GetStorage.layer.pipe(Layer.provide(ApiClient.layer))))
