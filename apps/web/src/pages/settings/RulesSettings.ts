import type { Folder } from "@aruvi/api/domain/Item"
import { Rule, type RuleActions } from "@aruvi/api/domain/Rule"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Switch } from "effect/ui/kit"
import { confirmDialog, settingSwitch, textField } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { icon, type IconName } from "../../components/Icons.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { UpdateSettings } from "../../services/Commands.ts"
import { GetSettings, ListFolders } from "../../services/Library.ts"
import { strings } from "../../strings.ts"

const t = strings.rules

class ListRules extends Query.Service<ListRules>()("aruvi/ListRules", {
  success: Schema.Array(Rule),
  staleTime: "30 seconds",
  reactivityKeys: () => ["rules"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.rules.list().pipe(Effect.orDie)
  }))
}

const Actions = Schema.Struct({
  addTags: Schema.optional(Schema.Array(Schema.String)),
  folder: Schema.optional(Schema.String),
  pin: Schema.optional(Schema.Boolean),
  readLater: Schema.optional(Schema.Boolean),
  archive: Schema.optional(Schema.Boolean)
})

/** Makes a rule, or saves one being edited. Fails with the message to show. */
class SaveRule extends Command.Service<SaveRule>()("aruvi/SaveRule", {
  args: { id: Schema.NullOr(Schema.String), query: Schema.String, actions: Actions },
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ id, query, actions }) =>
      (id === null
        ? api.rules.create({ payload: { name: query, query, actions } })
        : api.rules.update({ params: { id }, payload: { name: query, query, actions } })).pipe(
          Effect.tap(() => reactivity.invalidate(["rules"])),
          Effect.as(null),
          Effect.catch((error: { readonly message?: string }) => Effect.succeed(error.message ?? strings.errors.generic))
        )
  }))
}

class ToggleRule extends Command.Service<ToggleRule>()("aruvi/ToggleRule", { args: { id: Schema.String, enabled: Schema.Boolean } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id, enabled }) =>
      api.rules.update({ params: { id }, payload: { enabled } }).pipe(
        Effect.asVoid,
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["rules"]))
      )
  }))
}

class RunRule extends Command.Service<RunRule>()("aruvi/RunRule", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.rules.run({ params: { id } }).pipe(
        Effect.flatMap(({ items }) => changes.notify(t.ran(items))),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["rules"]))
      )
  }))
}

class DeleteRule extends Command.Service<DeleteRule>()("aruvi/DeleteRule", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.rules.delete({ params: { id } }).pipe(
        Effect.andThen(changes.notify(t.deleted)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["rules"]))
      )
  }))
}

class SaveAiInstructions extends Command.Service<SaveAiInstructions>()("aruvi/SaveAiInstructions", {
  args: { text: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ text }) =>
      api.me.updateSettings({ payload: { aiInstructions: text } }).pipe(
        Effect.andThen(changes.notify(t.aiSaved)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["settings"]))
      )
  }))
}

const Toggle = Schema.Literals(["pin", "readLater", "archive"])
type Toggle = typeof Toggle.Type
const toggles: ReadonlyArray<{ readonly key: Toggle; readonly label: string; readonly icon: IconName }> = [
  { key: "pin", label: t.pin, icon: "pin" },
  { key: "readLater", label: t.readLater, icon: "later" },
  { key: "archive", label: t.archive, icon: "archive" }
]

const Form = Schema.Struct({
  editing: Schema.NullOr(Schema.String),
  query: Schema.String,
  tags: Schema.String,
  folder: Schema.String,
  pin: Schema.Boolean,
  readLater: Schema.Boolean,
  archive: Schema.Boolean
})
type Form = typeof Form.Type
const emptyForm: Form = { editing: null, query: "", tags: "", folder: "", pin: false, readLater: false, archive: false }

const formActions = (form: Form): RuleActions => {
  const addTags = form.tags.split(",").map((tag) => tag.trim()).filter((tag) => tag !== "")
  return {
    ...(addTags.length > 0 ? { addTags } : {}),
    ...(form.folder !== "" ? { folder: form.folder } : {}),
    ...(form.pin ? { pin: true } : {}),
    ...(form.readLater ? { readLater: true } : {}),
    ...(form.archive ? { archive: true } : {})
  }
}

const hasAction = (form: Form) => Object.keys(formActions(form)).length > 0

const folderPath = (folders: ReadonlyArray<Folder>, id: string) => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const names: Array<string> = []
  for (let folder = byId.get(id); folder !== undefined && names.length < 20; folder = folder.parentId === null ? undefined : byId.get(folder.parentId)) {
    names.unshift(folder.name)
  }
  return names.join(" / ")
}

/** What a rule does, in a few words: "Tag design · Move to Work · Pin". */
const describe = (actions: RuleActions, folders: ReadonlyArray<Folder>) =>
  [
    actions.addTags !== undefined && actions.addTags.length > 0 ? t.tagWith(actions.addTags.join(", ")) : undefined,
    actions.folder !== undefined ? t.moveTo(folderPath(folders, actions.folder) || t.folder) : undefined,
    actions.pin === true ? t.pin : undefined,
    actions.readLater === true ? t.readLater : undefined,
    actions.archive === true ? t.archive : undefined
  ].filter((part) => part !== undefined).join(" · ")

const RulesMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { value: Schema.String },
  UpdatedTags: { value: Schema.String },
  PickedFolder: { value: Schema.String },
  Toggled: { key: Toggle },
  ClickedSave: {},
  Saved: { error: Schema.NullOr(Schema.String) },
  ClickedEdit: { rule: Rule },
  ClickedCancel: {},
  ToggledRule: { id: Schema.String, enabled: Schema.Boolean },
  ClickedRun: { id: Schema.String },
  ClickedDelete: { id: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: { id: Schema.String },
  UpdatedAi: { value: Schema.String },
  ClickedSaveAi: {},
  ToggledExistingOnly: { on: Schema.Boolean }
})

/** Rules that tidy new saves, and the person's own instructions for AI. */
export const RulesSettings = Html.component({
  name: "RulesSettings",
  model: Schema.Struct({
    form: Form,
    error: Schema.NullOr(Schema.String),
    confirming: Schema.NullOr(Schema.String),
    aiDraft: Schema.NullOr(Schema.String)
  }),
  message: RulesMessage,
  queries: {
    rules: { query: ListRules, args: () => ({}) },
    folders: { query: ListFolders, args: () => ({}) },
    settings: { query: GetSettings, args: () => ({}) }
  }
}).make({
  init: () => ({ form: emptyForm, error: null, confirming: null, aiDraft: null }),
  update: {
    UpdatedQuery: ($, { value }) => $.evolve({ form: { ...$.model.form, query: value } }),
    UpdatedTags: ($, { value }) => $.evolve({ form: { ...$.model.form, tags: value } }),
    PickedFolder: ($, { value }) => $.evolve({ form: { ...$.model.form, folder: value } }),
    Toggled: ($, { key }) => $.evolve({ form: { ...$.model.form, [key]: !$.model.form[key] } }),
    ClickedSave: ($) => {
      const { form } = $.model
      if (form.query.trim() === "") return $
      if (!hasAction(form)) return $.evolve({ error: t.needsAction })
      return $.evolve({ error: null }).run(
        SaveRule.make({ id: form.editing, query: form.query.trim(), actions: formActions(form) }).pipe(
          Command.map((error) => RulesMessage.Saved({ error }))
        )
      )
    },
    Saved: ($, { error }) => error === null ? $.evolve({ form: emptyForm, error: null }) : $.evolve({ error }),
    ClickedEdit: ($, { rule }) =>
      $.evolve({
        error: null,
        form: {
          editing: rule.id,
          query: rule.query,
          tags: (rule.actions.addTags ?? []).join(", "),
          folder: rule.actions.folder ?? "",
          pin: rule.actions.pin === true,
          readLater: rule.actions.readLater === true,
          archive: rule.actions.archive === true
        }
      }),
    ClickedCancel: ($) => $.evolve({ form: emptyForm, error: null }),
    ToggledRule: ($, { id, enabled }) => $.run(ToggleRule.make({ id, enabled })),
    ClickedRun: ($, { id }) => $.run(RunRule.make({ id })),
    ClickedDelete: ($, { id }) => $.evolve({ confirming: id }),
    CancelledDelete: ($) => $.evolve({ confirming: null }),
    ConfirmedDelete: ($, { id }) =>
      $.evolve({ confirming: null, form: $.model.form.editing === id ? emptyForm : $.model.form }).run(DeleteRule.make({ id })),
    UpdatedAi: ($, { value }) => $.evolve({ aiDraft: value }),
    ClickedSaveAi: ($) => $.model.aiDraft === null ? $ : $.evolve({ aiDraft: null }).run(SaveAiInstructions.make({ text: $.model.aiDraft })),
    ToggledExistingOnly: ($, { on }) => $.run(UpdateSettings.make({ patch: { aiExistingTagsOnly: on } }))
  },
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const settings = AsyncResult.isSuccess(h.queries.settings) ? h.queries.settings.value : undefined
    const busy = h.isRunning(SaveRule) || h.isRunning(DeleteRule) || h.isRunning(RunRule)
    const { form } = model
    const folderItems = [
      { value: "", label: t.noFolder },
      ...folders.filter((folder) => folder.query === null).map((folder) => ({ value: folder.id, label: folderPath(folders, folder.id) }))
        .sort((a, b) => a.label.localeCompare(b.label))
    ]
    const savedAi = settings?.aiInstructions ?? ""
    const aiText = model.aiDraft ?? savedAi
    return h.div.class("stack").children(
      h.section.class("card-section").attr("aria-labelledby", "rules-title").children(
        h.div.class("section-intro").children(h.h2.id("rules-title").children(t.title), h.p.class("setting-hint").children(t.hint)),
        AsyncResult.match(h.queries.rules, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            value.length === 0
              ? emptyState(h, { icon: "zap", title: t.empty, hint: t.emptyHint })
              : h.ul.class("plain-list").children(value.map((rule) =>
                h.li.key(rule.id).class("plain-row", form.editing === rule.id && "is-editing").children(
                  h.span.class("row-icon").children(icon(h, "zap")),
                  h.span.class("setting-text").children(
                    h.code.class("setting-title", "rule-query").children(rule.query),
                    h.span.class("setting-hint").children(
                      describe(rule.actions, folders),
                      rule.runs > 0 ? ` · ${t.acted(rule.runs)}` : ""
                    )
                  ),
                  h.button.class("button", "small", "quiet").attrs({ type: "button", "aria-label": t.runRule(rule.query) })
                    .disabled(busy || !rule.enabled).on("click", RulesMessage.ClickedRun({ id: rule.id })).children(icon(h, "play"), t.run),
                  h.button.class("button", "small", "quiet").attrs({ type: "button", "aria-label": t.editRule(rule.query) })
                    .on("click", RulesMessage.ClickedEdit({ rule })).children(icon(h, "pencil")),
                  confirmDialog(h, {
                    key: `delete-${rule.id}`,
                    open: model.confirming === rule.id,
                    trigger: h.button.class("button", "small", "quiet").attr("aria-label", t.deleteRule(rule.query)).children(icon(h, "trash")),
                    title: t.deleteTitle(rule.query),
                    description: t.deleteDescription,
                    cancelLabel: t.cancel,
                    onOpen: RulesMessage.ClickedDelete({ id: rule.id }),
                    onClose: RulesMessage.CancelledDelete(),
                    confirm: Button(h, {
                      element: h.button.class("button", "danger"),
                      onPress: RulesMessage.ConfirmedDelete({ id: rule.id })
                    }).children(t.confirmDelete)
                  }),
                  Switch(h, {
                    props: { checked: rule.enabled },
                    onToggle: ({ checked }) => RulesMessage.ToggledRule({ id: rule.id, enabled: checked }),
                    view: (parts) =>
                      parts.root(h.button.class("switch").attr("aria-label", t.on(rule.query))).children(parts.thumb(h.span.class("switch-thumb")))
                  })
                )
              ))
        }),
        h.form.class("rule-form").on("submit", RulesMessage.ClickedSave()).children(
          textField(h, {
            key: "rule-query",
            label: t.when,
            placeholder: t.whenPlaceholder,
            hint: t.whenHint,
            value: form.query,
            onUpdate: (value) => RulesMessage.UpdatedQuery({ value })
          }),
          h.div.class("inline-form").children(
            textField(h, {
              key: "rule-tags",
              label: t.addTags,
              placeholder: t.addTagsPlaceholder,
              value: form.tags,
              onUpdate: (value) => RulesMessage.UpdatedTags({ value })
            }),
            h.div.class("field").children(
              h.span.class("field-label").children(t.folder),
              SelectMenu(h, {
                key: "rule-folder",
                props: { label: t.folder, hideLabel: true, value: form.folder, items: folderItems },
                onEmit: { Picked: ({ value }) => RulesMessage.PickedFolder({ value }) }
              })
            )
          ),
          h.div.class("rule-toggles").attr("role", "group").attr("aria-label", t.title).children(
            toggles.map((toggle) =>
              h.button.key(toggle.key).class("button", "small", "toggle").attrs({ type: "button", "aria-pressed": form[toggle.key] ? "true" : "false" })
                .on("click", RulesMessage.Toggled({ key: toggle.key })).children(icon(h, toggle.icon), toggle.label)
            ),
            h.span.class("spacer"),
            form.editing !== null &&
              h.button.class("button", "small").attr("type", "button").on("click", RulesMessage.ClickedCancel()).children(t.cancel),
            h.button.class("button", "small", "primary").attr("type", "submit").disabled(busy || form.query.trim() === "")
              .children(form.editing === null ? icon(h, "plus") : null, form.editing === null ? t.make : t.save)
          ),
          model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
        )
      ),
      h.section.class("card-section").attr("aria-labelledby", "ai-rules-title").children(
        h.div.class("section-intro").children(h.h2.id("ai-rules-title").children(t.ai), h.p.class("setting-hint").children(t.aiHint)),
        h.div.class("field").children(
          h.label.class("visually-hidden").attr("for", "ai-instructions").children(t.aiInstructions),
          h.textarea.class("textarea", "ai-instructions").id("ai-instructions").attrs({ placeholder: t.aiPlaceholder, rows: "3", maxlength: "1000" })
            .value(aiText)
            .on("input", ({ value }) => RulesMessage.UpdatedAi({ value }))
        ),
        model.aiDraft !== null && model.aiDraft !== savedAi &&
          h.button.class("button", "small", "primary").attr("type", "button").on("click", RulesMessage.ClickedSaveAi()).children(t.aiSave),
        settingSwitch(h, {
          label: t.aiExistingOnly,
          hint: t.aiExistingOnlyHint,
          checked: settings?.aiExistingTagsOnly ?? false,
          onToggle: (on) => RulesMessage.ToggledExistingOnly({ on })
        })
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(
      ListRules.layer,
      ListFolders.layer,
      GetSettings.layer,
      SaveRule.layer,
      ToggleRule.layer,
      RunRule.layer,
      DeleteRule.layer,
      SaveAiInstructions.layer,
      UpdateSettings.layer
    ).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
