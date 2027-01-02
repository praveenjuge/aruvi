import type { Folder } from "@aruvi/api/domain/Item"
import { Rule, type RuleActions } from "@aruvi/api/domain/Rule"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Switch } from "effect/ui/kit"
import { confirmDialog, formDialog, textField } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { folderChoices, folderPath } from "../../components/Folders.ts"
import { icon, type IconName } from "../../components/Icons.ts"
import { RowMenu } from "../../components/RowMenu.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { ApiClient, Keys } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { ListFolders } from "../../services/Library.ts"
import { strings } from "../../strings.ts"
import { loaded, settingItem, settingsSection } from "./Parts.ts"

const t = strings.rules

class ListRules extends Query.Service<ListRules>()("aruvi/ListRules", {
  success: Schema.Array(Rule),
  staleTime: "30 seconds",
  reactivityKeys: () => [Keys.rules]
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
          Effect.tap(() => reactivity.invalidate([Keys.rules, Keys.activity])),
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
        Effect.ensuring(reactivity.invalidate([Keys.rules, Keys.activity]))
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
        Effect.ensuring(reactivity.invalidate([Keys.rules, Keys.activity]))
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
        Effect.ensuring(reactivity.invalidate([Keys.rules, Keys.activity]))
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

const RuleForm = Schema.Struct({
  editing: Schema.NullOr(Schema.String),
  query: Schema.String,
  tags: Schema.String,
  folder: Schema.String,
  pin: Schema.Boolean,
  readLater: Schema.Boolean,
  archive: Schema.Boolean
})
type RuleForm = typeof RuleForm.Type
const emptyForm: RuleForm = { editing: null, query: "", tags: "", folder: "", pin: false, readLater: false, archive: false }

const formActions = (form: RuleForm): RuleActions => {
  const addTags = form.tags.split(",").map((tag) => tag.trim()).filter((tag) => tag !== "")
  return {
    ...(addTags.length > 0 ? { addTags } : {}),
    ...(form.folder !== "" ? { folder: form.folder } : {}),
    ...(form.pin ? { pin: true } : {}),
    ...(form.readLater ? { readLater: true } : {}),
    ...(form.archive ? { archive: true } : {})
  }
}

const hasAction = (form: RuleForm) => Object.keys(formActions(form)).length > 0

const describe = (rule: Rule, folders: ReadonlyArray<Folder>) => {
  const { addTags = [], folder, pin, readLater, archive } = rule.actions
  return [
    addTags.length > 0 && t.tagWith(addTags.join(", ")),
    folder !== undefined && t.moveTo(folderPath(folders, folder) || t.folder),
    pin === true && t.pin,
    readLater === true && t.readLater,
    archive === true && t.archive,
    !rule.enabled && t.off,
    rule.enabled && rule.runs > 0 && t.acted(rule.runs)
  ].filter((part) => part !== false).join(" · ")
}

const RulesMessage = UiSchema.TaggedEnum({
  ClickedNew: {},
  ClickedEdit: { rule: Rule },
  ClosedForm: {},
  UpdatedQuery: { value: Schema.String },
  UpdatedTags: { value: Schema.String },
  PickedFolder: { value: Schema.String },
  Toggled: { key: Toggle },
  Submitted: {},
  Saved: { error: Schema.NullOr(Schema.String) },
  ToggledRule: { id: Schema.String, enabled: Schema.Boolean },
  ClickedRun: { id: Schema.String },
  ClickedDelete: { rule: Rule },
  CancelledDelete: {},
  ConfirmedDelete: {}
})

export const RulesSection = Html.component({
  name: "RulesSection",
  model: Schema.Struct({
    writing: Schema.Boolean,
    form: RuleForm,
    error: Schema.NullOr(Schema.String),
    confirming: Schema.Boolean,
    deleting: Schema.Struct({ id: Schema.String, query: Schema.String })
  }),
  message: RulesMessage,
  queries: {
    rules: { query: ListRules, args: () => ({}) },
    folders: { query: ListFolders, args: () => ({}) }
  }
}).make({
  init: () => ({ writing: false, form: emptyForm, error: null, confirming: false, deleting: { id: "", query: "" } }),
  update: {
    ClickedNew: ($) => $.evolve({ writing: true, form: emptyForm, error: null }),
    ClickedEdit: ($, { rule }) =>
      $.evolve({
        writing: true,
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
    ClosedForm: ($) => $.evolve({ writing: false }),
    UpdatedQuery: ($, { value }) => $.evolve({ form: { ...$.model.form, query: value } }),
    UpdatedTags: ($, { value }) => $.evolve({ form: { ...$.model.form, tags: value } }),
    PickedFolder: ($, { value }) => $.evolve({ form: { ...$.model.form, folder: value } }),
    Toggled: ($, { key }) => $.evolve({ form: { ...$.model.form, [key]: !$.model.form[key] } }),
    Submitted: ($) => {
      const { form } = $.model
      if (form.query.trim() === "") return $.model
      if (!hasAction(form)) return $.evolve({ error: t.needsAction })
      return $.evolve({ error: null }).run(
        SaveRule.make({ id: form.editing, query: form.query.trim(), actions: formActions(form) }).pipe(
          Command.map((error) => RulesMessage.Saved({ error }))
        )
      )
    },
    Saved: ($, { error }) => error === null ? $.evolve({ writing: false }) : $.evolve({ error }),
    ToggledRule: ($, { id, enabled }) => $.run(ToggleRule.make({ id, enabled })),
    ClickedRun: ($, { id }) => $.run(RunRule.make({ id })),
    ClickedDelete: ($, { rule }) => $.evolve({ confirming: true, deleting: { id: rule.id, query: rule.query } }),
    CancelledDelete: ($) => $.evolve({ confirming: false }),
    ConfirmedDelete: ($) => $.evolve({ confirming: false }).run(DeleteRule.make({ id: $.model.deleting.id }))
  },
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const { form } = model
    const add = () => h.button.class("button").attr("type", "button").on("click", RulesMessage.ClickedNew()).children(icon(h, "plus"), t.make)
    const row = (rule: Rule) =>
      settingItem(
        h,
        rule.id,
        { icon: "zap", title: h.code(rule.query), hint: describe(rule, folders) },
        Switch(h, {
          props: { checked: rule.enabled },
          onToggle: ({ checked }) => RulesMessage.ToggledRule({ id: rule.id, enabled: checked }),
          view: (parts) => parts.root(h.button.class("switch").attr("aria-label", t.on(rule.query))).children(parts.thumb(h.span.class("switch-thumb")))
        }),
        RowMenu(h, {
          key: `more-${rule.id}`,
          props: {
            label: strings.settings.more(rule.query),
            groups: [
              {
                items: [
                  ...(rule.enabled ? [{ value: "run", label: t.run, icon: "play" as const }] : []),
                  { value: "edit", label: t.edit, icon: "pencil" }
                ]
              },
              { items: [{ value: "delete", label: t.confirmDelete, icon: "trash", danger: true }] }
            ]
          },
          onEmit: {
            Picked: ({ value }) =>
              value === "run"
                ? RulesMessage.ClickedRun({ id: rule.id })
                : value === "edit"
                ? RulesMessage.ClickedEdit({ rule })
                : RulesMessage.ClickedDelete({ rule })
          }
        })
      )
    const some = AsyncResult.isSuccess(h.queries.rules) && h.queries.rules.value.length > 0
    return settingsSection(
      h,
      { id: "rules-title", title: t.title, hint: t.hint, action: some && add() },
      loaded(h, h.queries.rules, (rules) =>
        rules.length === 0
          ? h.div.class("settings-card").children(emptyState(h, { icon: "zap", title: t.empty, hint: t.emptyHint, action: add() }))
          : h.ul.class("settings-card").children(rules.map(row))),
      formDialog(
        h,
        {
          key: "rule",
          open: model.writing,
          title: form.editing === null ? t.make : t.edit,
          hint: t.makeHint,
          className: "wide",
          submit: form.editing === null ? t.makeIt : t.save,
          disabled: h.isRunning(SaveRule) || form.query.trim() === "",
          error: model.error,
          onSubmit: RulesMessage.Submitted(),
          onClose: RulesMessage.ClosedForm()
        },
        textField(h, {
          key: "rule-query",
          label: t.when,
          placeholder: "site:github.com",
          hint: t.whenHint,
          takeFocus: true,
          value: form.query,
          onUpdate: (value) => RulesMessage.UpdatedQuery({ value })
        }),
        h.div.class("field-pair").children(
          textField(h, {
            key: "rule-tags",
            label: t.addTags,
            placeholder: t.addTagsPlaceholder,
            value: form.tags,
            onUpdate: (value) => RulesMessage.UpdatedTags({ value })
          }),
          SelectMenu(h, {
            key: "rule-folder",
            props: { label: t.folder, value: form.folder, items: folderChoices(folders, t.noFolder) },
            onEmit: { Picked: ({ value }) => RulesMessage.PickedFolder({ value }) }
          })
        ),
        h.div.class("field").children(
          h.span.class("field-label").id("rule-also").children(t.also),
          h.div.class("row-actions").attrs({ role: "group", "aria-labelledby": "rule-also" }).children(
            toggles.map((toggle) =>
              h.button.key(toggle.key).class("button", "toggle").attrs({ type: "button", "aria-pressed": form[toggle.key] ? "true" : "false" })
                .on("click", RulesMessage.Toggled({ key: toggle.key })).children(icon(h, toggle.icon), toggle.label)
            )
          )
        )
      ),
      confirmDialog(h, {
        key: "delete-rule",
        open: model.confirming,
        title: t.deleteTitle(model.deleting.query),
        description: t.deleteDescription,
        cancelLabel: strings.cancel,
        onClose: RulesMessage.CancelledDelete(),
        confirm: Button(h, { element: h.button.class("button", "danger"), onPress: RulesMessage.ConfirmedDelete() }).children(t.confirmDelete)
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListRules.layer, ListFolders.layer, SaveRule.layer, ToggleRule.layer, RunRule.layer, DeleteRule.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
