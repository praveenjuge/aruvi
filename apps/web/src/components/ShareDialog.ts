import { type Share, ShareKind } from "@aruvi/api/domain/Feed"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Dialog } from "effect/ui/kit"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { CopyText } from "../services/Commands.ts"
import { CreateShare, DeleteShare, ListShares } from "../services/Shares.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"
import { SelectMenu } from "./SelectMenu.ts"
import { exactTime } from "./Time.ts"

const t = strings.shareLinks

const durations = [
  { value: "", label: t.never },
  { value: "1", label: t.days(1) },
  { value: "7", label: t.days(7) },
  { value: "30", label: t.days(30) }
]

const ShareMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PickedDays: { value: Schema.String },
  ClickedCreate: {},
  ClickedCopy: { url: Schema.String },
  ClickedStop: { id: Schema.String }
})

const ShareEvents = UiSchema.TaggedEnum({ Closed: {} })

/** When a link stops working, in words. */
export const expiryText = (share: Share) => share.expiresAt === null ? t.forever : t.untilDate(exactTime(share.expiresAt))

/**
 * Makes and lists read-only links to one item, a folder or a tag. A new link
 * is copied as it's made. Turning one off can't be undone, so its button
 * asks to be pressed a second time.
 */
export const ShareDialog = Html.component({
  name: "ShareDialog",
  props: Schema.Struct({ kind: ShareKind, target: Schema.String, label: Schema.String, open: Schema.Boolean }),
  /** `stopping` is the link whose Stop button was pressed once and now asks to be pressed again. */
  model: Schema.Struct({ days: Schema.String, stopping: Schema.NullOr(Schema.String) }),
  message: ShareMessage,
  events: ShareEvents,
  queries: {
    shares: { query: ListShares, args: ({ props }) => ({ kind: props.kind, target: props.target }) }
  }
}).make({
  init: () => ({ days: "", stopping: null }),
  update: {
    RequestedOpen: ($) => $,
    RequestedClose: ($) => $.evolve({ stopping: null }).emit(ShareEvents.Closed()),
    PickedDays: ($, { value }) => $.evolve({ days: value }),
    ClickedCreate: ($) =>
      $.run(CreateShare.make({ kind: $.props.kind, target: $.props.target, days: $.model.days === "" ? null : Number($.model.days) })),
    ClickedCopy: ($, { url }) => $.run(CopyText.make({ text: url, done: t.copied })),
    ClickedStop: ($, { id }) => $.model.stopping === id ? $.evolve({ stopping: null }).run(DeleteShare.make({ id })) : $.evolve({ stopping: id })
  },
  view: (h, model) => {
    const shares = AsyncResult.isSuccess(h.queries.shares) ? h.queries.shares.value : []
    const busy = h.isRunning(CreateShare) || h.isRunning(DeleteShare)
    return Dialog(h, {
      key: "share",
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => ShareMessage.RequestedOpen(),
        RequestedClose: () => ShareMessage.RequestedClose(),
        Settled: () => undefined
      },
      view: (dialog) =>
        h.div.class("dialog-root").children(dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog", "share-dialog")).children(
              dialog.title(h.h2).children(t.shareTitle(h.props.label)),
              dialog.description(h.p.class("muted")).children(h.props.kind === "item" ? t.itemHint : t.listHint),
              shares.length > 0 && h.ul.class("share-links").children(shares.map((share) =>
                h.li.key(share.id).class("share-link").children(
                  h.input.class("input", "share-url").attrs({ readonly: "", "aria-label": t.copyLink(h.props.label) }).value(share.url),
                  h.span.class("share-meta").children(expiryText(share)),
                  h.button.class("button", "small").attrs({ type: "button" }).on("click", ShareMessage.ClickedCopy({ url: share.url }))
                    .children(icon(h, "copy"), t.copy),
                  h.button.class("button", "small", "quiet", "danger").attrs({ type: "button" }).disabled(busy)
                    .on("click", ShareMessage.ClickedStop({ id: share.id })).children(model.stopping === share.id ? t.stopConfirm : t.stop)
                )
              )),
              h.div.class("dialog-actions", "share-create").children(
                h.div.class("share-expiry").children(
                  SelectMenu(h, {
                    key: "share-days",
                    props: { label: t.expires, value: model.days, items: durations },
                    onEmit: { Picked: ({ value }) => ShareMessage.PickedDays({ value }) }
                  })
                ),
                dialog.close(h.button.class("button")).children(t.done),
                Button(h, { element: h.button.class("button", "primary").disabled(busy), onPress: ShareMessage.ClickedCreate() })
                  .children(icon(h, "link"), t.create)
              )
            )
          )
        ))
    })
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListShares.layer, CreateShare.layer, DeleteShare.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
