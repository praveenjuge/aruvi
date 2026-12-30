import type { TagCleanup, TagSummary } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { appBar, searchField } from "../components/AppBar.ts"
import { formDialog, textField } from "../components/Controls.ts"
import { emptyState } from "../components/EmptyState.ts"
import { RowMenu } from "../components/RowMenu.ts"
import { FocusSearch, searchKey } from "../components/SearchKey.ts"
import { usesOf as uses } from "../components/Tags.ts"
import { ViewMenu } from "../components/ViewMenu.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { DeleteTags, MergeTags } from "../services/Commands.ts"
import { TagOrder, TagsSort } from "../services/Layout.ts"
import { GetTagCleanup, ListTags } from "../services/Library.ts"
import { strings } from "../strings.ts"
import { loaded, settingsSection } from "./settings/Parts.ts"

const t = strings.tags

const SEARCH = "tag-search"

/** How many tags show before asking for the rest. A row holds a menu, so thousands at once would be slow. */
const FIRST = 100

const TagsMessage = UiSchema.TaggedEnum({
  ClickedMerge: { tags: Schema.Array(Schema.String), into: Schema.String },
  ClickedRemove: { names: Schema.Array(Schema.String) },
  UpdatedFind: { value: Schema.String },
  PressedSearch: {},
  PickedView: { group: Schema.String, value: Schema.String },
  ClickedShowAll: {},
  ClickedRename: { name: Schema.String },
  UpdatedName: { name: Schema.String },
  SubmittedRename: {},
  CancelledRename: {}
})
type TagsMessage = typeof TagsMessage.Type
type H = Html.H<TagsMessage>

const By = Schema.Literals(["anyone", "you", "ai"])

const TagsModel = Schema.Struct({
  find: Schema.String,
  by: By,
  all: Schema.Boolean,
  renaming: Schema.Boolean,
  from: Schema.String,
  name: Schema.String
})

export const TagsPage = Html.component({
  name: "TagsPage",
  model: TagsModel,
  message: TagsMessage,
  queries: {
    tags: { query: ListTags, args: () => ({}) },
    cleanup: { query: GetTagCleanup, args: () => ({}) }
  },
  reads: { sort: TagsSort }
}).make({
  init: () => ({ find: "", by: "anyone" as const, all: false, renaming: false, from: "", name: "" }),
  update: {
    ClickedMerge: ($, { tags, into }) => $.run(MergeTags.make({ tags, into }).pipe(Command.asNoop)),
    ClickedRemove: ($, { names }) => $.run(DeleteTags.make({ names }).pipe(Command.asNoop)),
    UpdatedFind: ($, { value }) => $.evolve({ find: value }),
    PressedSearch: ($) => $.run(FocusSearch.make({ id: SEARCH })),
    PickedView: ($, { group, value }) =>
      group === "sort"
        ? $.run(TagsSort.set(value === "name" ? "name" : "used"))
        : $.evolve({ by: By.literals.find((by) => by === value) ?? "anyone" }),
    ClickedShowAll: ($) => $.evolve({ all: true }),
    ClickedRename: ($, { name }) => $.evolve({ renaming: true, from: name, name }),
    UpdatedName: ($, { name }) => $.evolve({ name }),
    CancelledRename: ($) => $.evolve({ renaming: false }),
    SubmittedRename: ($) => {
      const { from } = $.model
      const name = $.model.name.trim()
      if (name === "") return $.model
      const done = $.evolve({ renaming: false })
      return name === from ? done : done.run(MergeTags.make({ tags: [from], into: name }).pipe(Command.asNoop))
    }
  },
  subscriptions: () => [searchKey(TagsMessage.PressedSearch())],
  head: () => [Head.title(strings.library.tags)],
  view: (h, model) => {
    const busy = h.isRunning(MergeTags) || h.isRunning(DeleteTags)
    const cleanup = AsyncResult.isSuccess(h.queries.cleanup) ? h.queries.cleanup.value : undefined
    return h.div.class("screen").children(
      appBar(h, {
        title: strings.library.tags,
        titleId: "tags-title",
        search: searchField(h, { id: SEARCH, value: model.find, label: t.find, placeholder: t.find, onUpdate: (value) => TagsMessage.UpdatedFind({ value }) }),
        actions: [ViewMenu(h, {
          key: "view",
          props: {
            changed: model.by !== "anyone",
            groups: [
              {
                name: "by",
                label: t.addedBy,
                value: model.by,
                options: [
                  { value: "anyone", label: t.anyone, icon: "tags" },
                  { value: "you", label: strings.activity.you, icon: "user" },
                  { value: "ai", label: t.ai, icon: "sparkles", tone: "tone-violet" }
                ]
              },
              { name: "sort", label: strings.library.sort, value: h.reads.sort, options: TagOrder.literals.map((value) => ({ value, label: strings.folders.sorts[value] })) }
            ]
          },
          onEmit: { Picked: (picked) => TagsMessage.PickedView(picked), Chose: () => undefined }
        })]
      }),
      h.section.class("settings-page", "places").attr("aria-labelledby", "tags-title").children(
        cleanup !== undefined && cleanup.similar.length + cleanup.rare.length > 0 && settingsSection(
          h,
          { id: "suggestions-title", title: t.suggestions },
          h.div.class("settings-card").children(cleanupRows(h, cleanup, busy))
        ),
        settingsSection(
          h,
          { id: "all-tags-title", title: t.all },
          loaded(h, h.queries.tags, (tags) =>
            tags.length === 0
              ? emptyState(h, { icon: "tags", title: t.empty, hint: t.emptyHint })
              : tagTable(h, tags, model, h.reads.sort, busy))
        )
      ),
      formDialog(
        h,
        {
          key: "rename",
          open: model.renaming,
          title: t.renameTag(model.from),
          hint: t.renameHint,
          submit: t.rename,
          disabled: model.name.trim() === "",
          onSubmit: TagsMessage.SubmittedRename(),
          onClose: TagsMessage.CancelledRename()
        },
        textField(h, {
          key: "new-name",
          label: t.newName,
          takeFocus: true,
          value: model.name,
          onUpdate: (name) => TagsMessage.UpdatedName({ name })
        })
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListTags.layer, GetTagCleanup.layer, MergeTags.layer, DeleteTags.layer, FocusSearch.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

const hrefOf = (tag: TagSummary) => AppRoute.Library.href({ search: { q: `tag:${tag.name}` } })

const cleanupRows = (h: H, { similar, rare }: TagCleanup, busy: boolean) => {
  const row = (key: string, title: string, tags: ReadonlyArray<TagSummary>, action: View.Content<TagsMessage>) =>
    h.div.key(key).class("setting-row", "wide").children(
      h.div.class("setting-text").children(
        h.span.class("setting-title").children(title),
        h.ul.class("tag-list").children(tags.map((tag) =>
          h.li.key(tag.name).class("tag").children(h.a.attr("href", hrefOf(tag)).children(tag.name), h.span.class("tag-count").children(`${uses(tag)}`))
        ))
      ),
      action
    )
  return [
    ...similar.map((group) => {
      const into = group[0]!.name
      return row(
        group.map((tag) => tag.name).join("\u0000"),
        t.similar,
        group,
        h.button.class("button").attr("type", "button").disabled(busy)
          .on("click", TagsMessage.ClickedMerge({ tags: group.slice(1).map((tag) => tag.name), into })).children(t.mergeInto(into))
      )
    }),
    ...(rare.length === 0 ? [] : [row(
      "\u0000rare",
      t.rare(rare.length),
      rare,
      h.button.class("button", "danger").attr("type", "button").disabled(busy)
        .on("click", TagsMessage.ClickedRemove({ names: rare.map((tag) => tag.name) })).children(t.removeAll(rare.length))
    )])
  ]
}

const tagTable = (h: H, tags: ReadonlyArray<TagSummary>, model: typeof TagsModel.Type, sort: typeof TagOrder.Type, busy: boolean) => {
  const find = model.find.trim().toLowerCase()
  const found = tags
    .filter((tag) => tag.name.toLowerCase().includes(find) && (model.by === "anyone" || (tag.personCount === 0) === (model.by === "ai")))
    .sort((a, b) => (sort === "used" ? uses(b) - uses(a) : 0) || a.name.localeCompare(b.name))
  const shown = model.all ? found : found.slice(0, FIRST)
  if (found.length === 0) return h.p.class("muted").attr("role", "status").children(t.noMatch)
  return h.div.class("settings-card").children(
    h.table.class("table").children(
      h.thead(h.tr(
        h.th.attr("scope", "col").children(t.tag),
        h.th.class("number", "not-on-phone").attr("scope", "col").children(t.itemsColumn),
        h.th.class("not-on-phone").attr("scope", "col").children(t.addedBy),
        h.td.class("menu-cell")
      )),
      h.tbody(shown.map((tag) => {
        const byAi = tag.personCount === 0
        return h.tr.key(tag.name).children(
          h.th.attr("scope", "row").children(
            h.a.attr("href", hrefOf(tag)).children(tag.name),
            h.span.class("setting-hint", "on-phone").children(t.items(uses(tag)), byAi && ` · ${t.byAi}`)
          ),
          h.td.class("number", "not-on-phone").children(uses(tag).toLocaleString()),
          h.td.class("muted", "not-on-phone").children(byAi ? t.ai : strings.activity.you),
          h.td.class("menu-cell").children(RowMenu(h, {
            key: `more-${tag.name}`,
            props: {
              label: strings.settings.more(tag.name),
              groups: [
                { items: [{ value: "rename", label: t.rename, icon: "pencil" }] },
                { items: [{ value: "remove", label: t.remove, icon: "trash", danger: true }] }
              ]
            },
            onEmit: {
              Picked: ({ value }) =>
                value === "rename" ? TagsMessage.ClickedRename({ name: tag.name }) : busy ? undefined : TagsMessage.ClickedRemove({ names: [tag.name] })
            }
          }))
        )
      }))
    ),
    shown.length < found.length && h.div.class("load-older").children(
      h.button.class("button").attr("type", "button").on("click", TagsMessage.ClickedShowAll()).children(t.showAll(found.length))
    )
  )
}
