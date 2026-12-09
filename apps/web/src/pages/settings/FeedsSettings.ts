import type { Folder } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { confirmDialog, textField } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { icon, type IconName } from "../../components/Icons.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { expiryText } from "../../components/ShareDialog.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText } from "../../services/Commands.ts"
import { ListFolders } from "../../services/Library.ts"
import { CheckFeed, DeleteShare, FollowFeed, ListFeeds, ListShares, UnfollowFeed } from "../../services/Shares.ts"
import { strings } from "../../strings.ts"

const t = strings.feeds
const s = strings.shareLinks

const kindIcons: Record<"item" | "folder" | "tag", IconName> = { item: "link", folder: "folder", tag: "hash" }

const folderPath = (folders: ReadonlyArray<Folder>, id: string) => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const names: Array<string> = []
  for (let folder = byId.get(id); folder !== undefined && names.length < 20; folder = folder.parentId === null ? undefined : byId.get(folder.parentId)) {
    names.unshift(folder.name)
  }
  return names.join(" / ")
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

const FeedsMessage = UiSchema.TaggedEnum({
  UpdatedUrl: { value: Schema.String },
  PickedFolder: { value: Schema.String },
  ToggledReadLater: {},
  ClickedFollow: {},
  Followed: { error: Schema.NullOr(Schema.String) },
  ClickedCheck: { id: Schema.String },
  ClickedUnfollow: { id: Schema.String },
  CancelledUnfollow: {},
  ConfirmedUnfollow: { id: Schema.String },
  ClickedCopy: { url: Schema.String },
  ClickedStop: { id: Schema.String },
  CancelledStop: {},
  ConfirmedStop: { id: Schema.String }
})

/** Feeds the person follows, and the links they've shared. */
export const FeedsSettings = Html.component({
  name: "FeedsSettings",
  model: Schema.Struct({
    url: Schema.String,
    folder: Schema.String,
    readLater: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    confirming: Schema.NullOr(Schema.String)
  }),
  message: FeedsMessage,
  queries: {
    feeds: { query: ListFeeds, args: () => ({}) },
    shares: { query: ListShares, args: () => ({ kind: null, target: null }) },
    folders: { query: ListFolders, args: () => ({}) }
  }
}).make({
  init: () => ({ url: "", folder: "", readLater: false, error: null, confirming: null }),
  update: {
    UpdatedUrl: ($, { value }) => $.evolve({ url: value }),
    PickedFolder: ($, { value }) => $.evolve({ folder: value }),
    ToggledReadLater: ($) => $.evolve({ readLater: !$.model.readLater }),
    ClickedFollow: ($) =>
      $.model.url.trim() === "" ? $ : $.evolve({ error: null }).run(
        FollowFeed.make({ url: $.model.url.trim(), folder: $.model.folder === "" ? null : $.model.folder, readLater: $.model.readLater }).pipe(
          Command.map((error) => FeedsMessage.Followed({ error }))
        )
      ),
    Followed: ($, { error }) => error === null ? $.evolve({ url: "", error: null }) : $.evolve({ error }),
    ClickedCheck: ($, { id }) => $.run(CheckFeed.make({ id })),
    ClickedUnfollow: ($, { id }) => $.evolve({ confirming: id }),
    CancelledUnfollow: ($) => $.evolve({ confirming: null }),
    ConfirmedUnfollow: ($, { id }) => $.evolve({ confirming: null }).run(UnfollowFeed.make({ id })),
    ClickedCopy: ($, { url }) => $.run(CopyText.make({ text: url, done: s.copied })),
    ClickedStop: ($, { id }) => $.evolve({ confirming: id }),
    CancelledStop: ($) => $.evolve({ confirming: null }),
    ConfirmedStop: ($, { id }) => $.evolve({ confirming: null }).run(DeleteShare.make({ id }))
  },
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const busy = h.isRunning(FollowFeed)
    const folderItems = [
      { value: "", label: t.noFolder },
      ...folders.filter((folder) => folder.query === null).map((folder) => ({ value: folder.id, label: folderPath(folders, folder.id) }))
        .sort((a, b) => a.label.localeCompare(b.label))
    ]
    return h.div.class("stack").children(
      h.section.class("card-section").attr("aria-labelledby", "feeds-title").children(
        h.div.class("section-intro").children(h.h2.id("feeds-title").children(t.title), h.p.class("setting-hint").children(t.hint)),
        AsyncResult.match(h.queries.feeds, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            value.length === 0
              ? emptyState(h, { icon: "rss", title: t.empty, hint: t.emptyHint })
              : h.ul.class("plain-list").children(value.map((feed) =>
                h.li.key(feed.id).class("plain-row").children(
                  h.span.class("row-icon").children(icon(h, "rss")),
                  h.span.class("setting-text").children(
                    h.span.class("setting-title").children(feed.title),
                    h.span.class("setting-hint").children(
                      [
                        hostOf(feed.url),
                        t.saved(feed.saved),
                        feed.folderId === null ? null : folderPath(folders, feed.folderId),
                        feed.readLater ? t.readLater : null
                      ].filter((part) => part !== null && part !== "").join(" · ")
                    ),
                    feed.lastError !== null && h.span.class("setting-hint", "feed-error").children(t.failed(feed.lastError))
                  ),
                  h.button.class("button", "small", "quiet").attrs({ type: "button", "aria-label": t.checkFeed(feed.title) })
                    .disabled(h.isRunning(CheckFeed)).on("click", FeedsMessage.ClickedCheck({ id: feed.id })).children(icon(h, "refresh"), t.check),
                  confirmDialog(h, {
                    key: `unfollow-${feed.id}`,
                    open: model.confirming === feed.id,
                    trigger: h.button.class("button", "small", "quiet").attr("aria-label", t.unfollow(feed.title)).children(icon(h, "trash")),
                    title: t.unfollowTitle(feed.title),
                    description: t.unfollowDescription,
                    cancelLabel: t.cancel,
                    onOpen: FeedsMessage.ClickedUnfollow({ id: feed.id }),
                    onClose: FeedsMessage.CancelledUnfollow(),
                    confirm: Button(h, { element: h.button.class("button", "danger"), onPress: FeedsMessage.ConfirmedUnfollow({ id: feed.id }) })
                      .children(t.confirmUnfollow)
                  })
                )
              ))
        }),
        h.form.class("feed-form").on("submit", FeedsMessage.ClickedFollow()).children(
          textField(h, {
            key: "feed-url",
            label: t.address,
            placeholder: t.addressPlaceholder,
            value: model.url,
            onUpdate: (value) => FeedsMessage.UpdatedUrl({ value })
          }),
          h.div.class("rule-toggles").children(
            h.div.class("feed-folder").children(
              SelectMenu(h, {
                key: "feed-folder",
                props: { label: t.folder, hideLabel: true, value: model.folder, items: folderItems },
                onEmit: { Picked: ({ value }) => FeedsMessage.PickedFolder({ value }) }
              })
            ),
            h.button.class("button", "small", "toggle").attrs({ type: "button", "aria-pressed": model.readLater ? "true" : "false" })
              .on("click", FeedsMessage.ToggledReadLater()).children(icon(h, "later"), t.readLater),
            h.span.class("spacer"),
            h.button.class("button", "small", "primary").attr("type", "submit").disabled(busy || model.url.trim() === "")
              .children(icon(h, "plus"), t.follow)
          ),
          model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
        )
      ),
      h.section.class("card-section").attr("aria-labelledby", "shares-title").children(
        h.div.class("section-intro").children(h.h2.id("shares-title").children(s.title), h.p.class("setting-hint").children(s.hint)),
        AsyncResult.match(h.queries.shares, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            value.length === 0
              ? emptyState(h, { icon: "share", title: s.empty, hint: s.emptyHint })
              : h.ul.class("plain-list").children(value.map((share) => {
                const label = share.label === "" ? s.gone : share.kind === "tag" ? `#${share.label}` : share.label
                return h.li.key(share.id).class("plain-row").children(
                  h.span.class("row-icon").children(icon(h, kindIcons[share.kind])),
                  h.span.class("setting-text").children(
                    h.a.class("setting-title").attrs({ href: share.url, target: "_blank", rel: "noopener" }).children(label),
                    h.span.class("setting-hint").children(
                      `${s.kinds[share.kind]} · ${expiryText(share)} · `,
                      share.viewedAt === null ? s.neverOpened : [s.opened, " ", timeView(h, share.viewedAt)]
                    )
                  ),
                  h.button.class("button", "small", "quiet").attrs({ type: "button", "aria-label": s.copyLink(label) })
                    .on("click", FeedsMessage.ClickedCopy({ url: share.url })).children(icon(h, "copy"), s.copy),
                  confirmDialog(h, {
                    key: `stop-${share.id}`,
                    open: model.confirming === share.id,
                    trigger: h.button.class("button", "small", "quiet").attr("aria-label", s.stopLink(label)).children(icon(h, "trash")),
                    title: s.stopTitle,
                    description: s.stopDescription,
                    cancelLabel: t.cancel,
                    onOpen: FeedsMessage.ClickedStop({ id: share.id }),
                    onClose: FeedsMessage.CancelledStop(),
                    confirm: Button(h, { element: h.button.class("button", "danger"), onPress: FeedsMessage.ConfirmedStop({ id: share.id }) })
                      .children(s.stop)
                  })
                )
              }))
        })
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(
      ListFeeds.layer,
      ListShares.layer,
      ListFolders.layer,
      FollowFeed.layer,
      CheckFeed.layer,
      UnfollowFeed.layer,
      DeleteShare.layer,
      CopyText.layer
    ).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
