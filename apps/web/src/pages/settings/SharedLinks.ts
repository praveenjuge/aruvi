import type { ShareKind } from "@aruvi/api/domain/Feed"
import { Layer, Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { confirmDialog } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { icon, type IconName } from "../../components/Icons.ts"
import { RowMenu } from "../../components/RowMenu.ts"
import { expiryText } from "../../components/ShareDialog.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText } from "../../services/Commands.ts"
import { DeleteShare, ListShares } from "../../services/Shares.ts"
import { strings } from "../../strings.ts"
import { loaded, settingItem, settingsSection } from "./Parts.ts"

const t = strings.shareLinks

const kindIcons: Record<ShareKind, IconName> = { item: "link", folder: "folder", tag: "hash" }

const SharesMessage = UiSchema.TaggedEnum({
  ClickedCopy: { url: Schema.String },
  ClickedStop: { id: Schema.String },
  CancelledStop: {},
  ConfirmedStop: {}
})

export const SharedLinks = Html.component({
  name: "SharedLinks",
  model: Schema.Struct({ stopping: Schema.Boolean, id: Schema.String }),
  message: SharesMessage,
  queries: { shares: { query: ListShares, args: () => ({ kind: null, target: null }) } }
}).make({
  init: () => ({ stopping: false, id: "" }),
  update: {
    ClickedCopy: ($, { url }) => $.run(CopyText.make({ text: url, done: t.copied })),
    ClickedStop: ($, { id }) => $.evolve({ stopping: true, id }),
    CancelledStop: ($) => $.evolve({ stopping: false }),
    ConfirmedStop: ($) => $.evolve({ stopping: false }).run(DeleteShare.make({ id: $.model.id }))
  },
  view: (h, model) =>
    settingsSection(
      h,
      { id: "shares-title", title: t.title, hint: t.hint },
      loaded(h, h.queries.shares, (shares) =>
        shares.length === 0
          ? h.div.class("settings-card").children(emptyState(h, { icon: "link", title: t.empty, hint: t.emptyHint }))
          : h.ul.class("settings-card").children(shares.map((share) => {
            const label = share.label === "" ? t.gone : share.kind === "tag" ? `#${share.label}` : share.label
            return settingItem(
              h,
              share.id,
              {
                icon: kindIcons[share.kind],
                title: h.a.attrs({ href: share.url, target: "_blank", rel: "noopener" }).children(label),
                hint: [
                  `${t.kinds[share.kind]} · ${expiryText(share)} · `,
                  ...(share.viewedAt === null ? [t.neverOpened] : [t.opened, " ", timeView(h, share.viewedAt)])
                ]
              },
              h.button.class("button", "icon-on-phone").attrs({ type: "button", "aria-label": t.copyLink(label) })
                .on("click", SharesMessage.ClickedCopy({ url: share.url })).children(icon(h, "copy"), h.span.class("not-on-phone").children(t.copyIt)),
              RowMenu(h, {
                key: `more-${share.id}`,
                props: {
                  label: strings.settings.more(label),
                  groups: [{ items: [{ value: "stop", label: t.stop, icon: "trash", danger: true }] }]
                },
                onEmit: { Picked: () => SharesMessage.ClickedStop({ id: share.id }) }
              })
            )
          }))),
      confirmDialog(h, {
        key: "stop",
        open: model.stopping,
        title: t.stopTitle,
        description: t.stopDescription,
        cancelLabel: strings.cancel,
        onClose: SharesMessage.CancelledStop(),
        confirm: Button(h, { element: h.button.class("button", "danger"), onPress: SharesMessage.ConfirmedStop() }).children(t.stop)
      })
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(ListShares.layer, DeleteShare.layer, CopyText.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
