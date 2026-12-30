import type { Feed } from "@aruvi/api/domain/Feed"
import { hostOf } from "@aruvi/api/urls"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { siteBrand } from "../../components/Brands.ts"
import { confirmDialog, formDialog, settingSwitch, textField } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { folderChoices, folderPath } from "../../components/Folders.ts"
import { icon } from "../../components/Icons.ts"
import { RowMenu } from "../../components/RowMenu.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { ListFolders } from "../../services/Library.ts"
import { CheckFeed, FollowFeed, ListFeeds, UnfollowFeed } from "../../services/Shares.ts"
import { strings } from "../../strings.ts"
import { loaded, settingItem, settingsSection } from "./Parts.ts"

const t = strings.feeds

const FeedsMessage = UiSchema.TaggedEnum({
  ClickedNew: {},
  ClosedNew: {},
  UpdatedUrl: { value: Schema.String },
  PickedFolder: { value: Schema.String },
  ToggledReadLater: { on: Schema.Boolean },
  Submitted: {},
  Followed: { error: Schema.NullOr(Schema.String) },
  ClickedCheck: { id: Schema.String },
  ClickedUnfollow: { id: Schema.String, title: Schema.String },
  CancelledUnfollow: {},
  ConfirmedUnfollow: {}
})

const blank = { url: "", folder: "", readLater: false, error: null }

export const FeedsSection = Html.component({
  name: "FeedsSection",
  model: Schema.Struct({
    adding: Schema.Boolean,
    url: Schema.String,
    folder: Schema.String,
    readLater: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    stopping: Schema.Boolean,
    feed: Schema.Struct({ id: Schema.String, title: Schema.String })
  }),
  message: FeedsMessage,
  queries: {
    feeds: { query: ListFeeds, args: () => ({}) },
    folders: { query: ListFolders, args: () => ({}) }
  }
}).make({
  init: () => ({ ...blank, adding: false, stopping: false, feed: { id: "", title: "" } }),
  update: {
    ClickedNew: ($) => $.evolve({ ...blank, adding: true }),
    ClosedNew: ($) => $.evolve({ adding: false }),
    UpdatedUrl: ($, { value }) => $.evolve({ url: value }),
    PickedFolder: ($, { value }) => $.evolve({ folder: value }),
    ToggledReadLater: ($, { on }) => $.evolve({ readLater: on }),
    Submitted: ($) =>
      $.model.url.trim() === "" ? $.model : $.evolve({ error: null }).run(
        FollowFeed.make({ url: $.model.url.trim(), folder: $.model.folder === "" ? null : $.model.folder, readLater: $.model.readLater }).pipe(
          Command.map((error) => FeedsMessage.Followed({ error }))
        )
      ),
    Followed: ($, { error }) => error === null ? $.evolve({ adding: false }) : $.evolve({ error }),
    ClickedCheck: ($, { id }) => $.run(CheckFeed.make({ id })),
    ClickedUnfollow: ($, feed) => $.evolve({ stopping: true, feed: { id: feed.id, title: feed.title } }),
    CancelledUnfollow: ($) => $.evolve({ stopping: false }),
    ConfirmedUnfollow: ($) => $.evolve({ stopping: false }).run(UnfollowFeed.make({ id: $.model.feed.id }))
  },
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const checking = h.isRunning(CheckFeed)
    const follow = () =>
      h.button.class("button").attr("type", "button").on("click", FeedsMessage.ClickedNew()).children(icon(h, "plus"), t.followSite)
    const row = (feed: Feed) =>
      settingItem(
        h,
        feed.id,
        {
          icon: "rss",
          brand: siteBrand(hostOf(feed.url) ?? ""),
          title: feed.title,
          hint: [
            hostOf(feed.url) ?? feed.url,
            feed.folderId === null ? "" : folderPath(folders, feed.folderId),
            feed.readLater ? t.readLater : "",
            t.saved(feed.saved)
          ].filter((part) => part !== "").join(" · "),
          error: feed.lastError === null ? null : t.failed(feed.lastError)
        },
        feed.lastError !== null &&
          h.button.class("button", "not-on-phone").attrs({ type: "button", "aria-label": t.checkFeed(feed.title) }).disabled(checking)
            .on("click", FeedsMessage.ClickedCheck({ id: feed.id })).children(icon(h, "refresh"), t.tryAgain),
        RowMenu(h, {
          key: `more-${feed.id}`,
          props: {
            label: strings.settings.more(feed.title),
            groups: [
              { items: [{ value: "check", label: t.check, icon: "refresh" }] },
              { items: [{ value: "unfollow", label: t.confirmUnfollow, icon: "trash", danger: true }] }
            ]
          },
          onEmit: {
            Picked: ({ value }) =>
              value === "check" ? FeedsMessage.ClickedCheck({ id: feed.id }) : FeedsMessage.ClickedUnfollow({ id: feed.id, title: feed.title })
          }
        })
      )
    const some = AsyncResult.isSuccess(h.queries.feeds) && h.queries.feeds.value.length > 0
    return settingsSection(
      h,
      { id: "feeds-title", title: t.title, hint: t.hint, action: some && follow() },
      loaded(h, h.queries.feeds, (feeds) =>
        feeds.length === 0
          ? h.div.class("settings-card").children(emptyState(h, { icon: "rss", title: t.empty, hint: t.emptyHint, action: follow() }))
          : h.ul.class("settings-card").children(feeds.map(row))),
      formDialog(
        h,
        {
          key: "follow",
          open: model.adding,
          title: t.followSite,
          hint: t.followHint,
          submit: t.follow,
          disabled: h.isRunning(FollowFeed) || model.url.trim() === "",
          error: model.error,
          onSubmit: FeedsMessage.Submitted(),
          onClose: FeedsMessage.ClosedNew()
        },
        textField(h, {
          key: "feed-url",
          label: t.address,
          placeholder: t.addressPlaceholder,
          hint: t.addressHint,
          takeFocus: true,
          value: model.url,
          onUpdate: (value) => FeedsMessage.UpdatedUrl({ value })
        }),
        SelectMenu(h, {
          key: "feed-folder",
          props: { label: t.folder, value: model.folder, items: folderChoices(folders, t.noFolder) },
          onEmit: { Picked: ({ value }) => FeedsMessage.PickedFolder({ value }) }
        }),
        settingSwitch(h, { label: t.alsoReadLater, checked: model.readLater, onToggle: (on) => FeedsMessage.ToggledReadLater({ on }) })
      ),
      confirmDialog(h, {
        key: "unfollow",
        open: model.stopping,
        title: t.unfollowTitle(model.feed.title),
        description: t.unfollowDescription,
        cancelLabel: strings.cancel,
        onClose: FeedsMessage.CancelledUnfollow(),
        confirm: Button(h, { element: h.button.class("button", "danger"), onPress: FeedsMessage.ConfirmedUnfollow() }).children(t.confirmUnfollow)
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListFeeds.layer, ListFolders.layer, FollowFeed.layer, CheckFeed.layer, UnfollowFeed.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
