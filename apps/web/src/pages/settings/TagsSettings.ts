import type { TagSummary } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Dialog, Field, Form, Input } from "effect/ui/kit"
import { emptyState } from "../../components/EmptyState.ts"
import { AppRoute } from "../../routes.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { DeleteTags, MergeTags } from "../../services/Commands.ts"
import { GetTagCleanup, ListTags } from "../../services/Library.ts"
import { strings } from "../../strings.ts"

const t = strings.tags

const TagsMessage = UiSchema.TaggedEnum({
  ClickedMerge: { tags: Schema.Array(Schema.String), into: Schema.String },
  ClickedRemove: { names: Schema.Array(Schema.String) },
  ClickedRename: { name: Schema.String },
  UpdatedName: { name: Schema.String },
  SubmittedRename: {},
  CancelledRename: {}
})
type TagsMessage = typeof TagsMessage.Type
type H = Html.H<TagsMessage>

const Renaming = Schema.NullOr(Schema.Struct({ from: Schema.String, name: Schema.String }))

const uses = (tag: TagSummary) => tag.personCount + tag.aiCount

/**
 * Every tag, with the ones worth tidying on top: tags that look alike, to
 * merge, and tags on one item, to drop. Each change has an Undo toast.
 */
export const TagsSettings = Html.component({
  name: "TagsSettings",
  model: Schema.Struct({ renaming: Renaming }),
  message: TagsMessage,
  queries: {
    tags: { query: ListTags, args: () => ({}) },
    cleanup: { query: GetTagCleanup, args: () => ({}) }
  }
}).make({
  init: () => ({ renaming: null }),
  update: {
    ClickedMerge: ($, { tags, into }) => $.run(MergeTags.make({ tags, into }).pipe(Command.asNoop)),
    ClickedRemove: ($, { names }) => $.run(DeleteTags.make({ names }).pipe(Command.asNoop)),
    ClickedRename: ($, { name }) => $.evolve({ renaming: { from: name, name } }),
    UpdatedName: ($, { name }) => $.evolve({ renaming: (r) => r === null ? r : { ...r, name } }),
    CancelledRename: ($) => $.evolve({ renaming: null }),
    SubmittedRename: ($) => {
      const renaming = $.model.renaming
      if (renaming === null) return $.model
      const done = $.evolve({ renaming: null })
      const name = renaming.name.trim()
      return name === "" || name === renaming.from ? done : done.run(MergeTags.make({ tags: [renaming.from], into: name }).pipe(Command.asNoop))
    }
  },
  view: (h, model) => {
    const busy = h.isRunning(MergeTags) || h.isRunning(DeleteTags)
    return h.div.class("stack").children(
      AsyncResult.match(h.queries.tags, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").attr("role", "alert").children(strings.errors.generic),
        onSuccess: ({ value }) =>
          value.length === 0
            ? emptyState(h, { icon: "hash", title: t.empty, hint: t.emptyHint })
            : [
              ...(AsyncResult.isSuccess(h.queries.cleanup) ? cleanupView(h, h.queries.cleanup.value, busy) : []),
              allTags(h, value, busy)
            ]
      }),
      renameDialog(h, model.renaming)
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListTags.layer, GetTagCleanup.layer, MergeTags.layer, DeleteTags.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

const tagPill = (h: H, tag: TagSummary) =>
  h.li.key(tag.name).class("tag", tag.personCount === 0 ? "tag-ai" : "").children(
    h.a.attr("href", AppRoute.Library.href({ search: { q: `tag:${tag.name}` } })).children(tag.name),
    h.span.class("tag-count").children(String(uses(tag)))
  )

const cleanupView = (h: H, cleanup: { similar: ReadonlyArray<ReadonlyArray<TagSummary>>; rare: ReadonlyArray<TagSummary> }, busy: boolean) => [
  cleanup.similar.length > 0 &&
    h.section.key("similar").class("card-section").attr("aria-labelledby", "similar-title").children(
      h.div.class("section-intro").children(h.h2.id("similar-title").children(t.similar), h.p.class("setting-hint").children(t.similarHint)),
      h.ul.class("plain-list").children(cleanup.similar.map((group) => {
        const into = group[0]!.name
        return h.li.key(group.map((tag) => tag.name).join("\u0000")).class("plain-row").children(
          h.ul.class("tag-list", "grow").children(group.map((tag) => tagPill(h, tag))),
          h.button.class("button", "small").attr("type", "button").disabled(busy)
            .on("click", TagsMessage.ClickedMerge({ tags: group.slice(1).map((tag) => tag.name), into }))
            .children(t.mergeInto(into))
        )
      }))
    ),
  cleanup.rare.length > 0 &&
    h.section.key("rare").class("card-section").attr("aria-labelledby", "rare-title").children(
      h.div.class("section-intro").children(h.h2.id("rare-title").children(t.rare), h.p.class("setting-hint").children(t.rareHint)),
      h.ul.class("tag-list").children(cleanup.rare.map((tag) => tagPill(h, tag))),
      h.button.class("button", "small", "danger").attr("type", "button").disabled(busy)
        .on("click", TagsMessage.ClickedRemove({ names: cleanup.rare.map((tag) => tag.name) }))
        .children(t.removeAll(cleanup.rare.length))
    )
]

const allTags = (h: H, tags: ReadonlyArray<TagSummary>, busy: boolean) =>
  h.section.key("all").class("card-section").attr("aria-labelledby", "all-tags-title").children(
    h.div.class("section-intro").children(h.h2.id("all-tags-title").children(t.all), h.p.class("setting-hint").children(t.allHint)),
    h.ul.class("plain-list").children(tags.map((tag) =>
      h.li.key(tag.name).class("plain-row").children(
        h.span.class("tag-row-text").children(
          h.a.class("tag-row-name").attr("href", AppRoute.Library.href({ search: { q: `tag:${tag.name}` } })).children(tag.name),
          h.span.class("meta").children(t.items(uses(tag)), tag.personCount === 0 ? ` · ${t.byAi}` : "")
        ),
        h.div.class("row-actions").children(
          h.button.class("button", "small", "quiet").attrs({ type: "button", "aria-label": t.renameTag(tag.name) })
            .disabled(busy).on("click", TagsMessage.ClickedRename({ name: tag.name })).children(t.rename),
          h.button.class("button", "small", "quiet", "danger").attrs({ type: "button", "aria-label": t.removeTag(tag.name) })
            .disabled(busy).on("click", TagsMessage.ClickedRemove({ names: [tag.name] })).children(t.remove)
        )
      )
    ))
  )

const renameDialog = (h: H, renaming: typeof Renaming.Type) =>
  Dialog(h, {
    props: { open: renaming !== null },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => TagsMessage.CancelledRename(),
      Settled: () => undefined
    },
    view: (dialog) =>
      h.div.class("dialog-root").children(dialog.portal(h.div)?.children(
        dialog.backdrop(h.div.class("dialog-backdrop")),
        dialog.viewport(h.div.class("dialog-viewport")).children(
          dialog.popup(h.div.class("dialog", "small")).children(
            dialog.title(h.h2).children(t.renameTag(renaming?.from ?? "")),
            Form(h, {
              onEmit: { Submitted: () => TagsMessage.SubmittedRename() },
              view: (form) =>
                form.root(h.form.class("stack")).children(
                  Field(h, {
                    view: (field) =>
                      field.root(h.div.class("field")).children(
                        field.label(h.label.class("visually-hidden")).children(t.newName),
                        Input(h, {
                          element: dialog.initialFocus(field.control(h.input.class("input").attrs({ placeholder: t.newName, autocomplete: "off" }))),
                          props: { value: renaming?.name ?? "" },
                          onUpdate: ({ value }) => TagsMessage.UpdatedName({ name: value })
                        })
                      )
                  }),
                  h.div.class("dialog-actions").children(
                    Button(h, { element: dialog.close(h.button.class("button")) }).children(strings.cancel),
                    Button(h, {
                      element: h.button.class("button", "primary"),
                      props: { type: "submit", disabled: (renaming?.name ?? "").trim() === "", focusableWhenDisabled: true }
                    }).children(strings.save)
                  )
                )
            })
          )
        )
      ))
  })
