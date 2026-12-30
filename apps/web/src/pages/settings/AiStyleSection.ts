import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { settingSwitch } from "../../components/Controls.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { UpdateSettings } from "../../services/Commands.ts"
import { GetSettings } from "../../services/Library.ts"
import { strings } from "../../strings.ts"
import { settingsSection } from "./Parts.ts"

const t = strings.rules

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

const AiStyleMessage = UiSchema.TaggedEnum({
  UpdatedText: { value: Schema.String },
  ClickedSave: {},
  ToggledExistingOnly: { on: Schema.Boolean }
})

export const AiStyleSection = Html.component({
  name: "AiStyleSection",
  model: Schema.Struct({ draft: Schema.NullOr(Schema.String) }),
  message: AiStyleMessage,
  queries: { settings: { query: GetSettings, args: () => ({}) } }
}).make({
  init: () => ({ draft: null }),
  update: {
    UpdatedText: ($, { value }) => $.evolve({ draft: value }),
    ClickedSave: ($) => $.model.draft === null ? $.model : $.evolve({ draft: null }).run(SaveAiInstructions.make({ text: $.model.draft })),
    ToggledExistingOnly: ($, { on }) => $.run(UpdateSettings.make({ patch: { aiExistingTagsOnly: on } }))
  },
  view: (h, { draft }) => {
    const settings = AsyncResult.isSuccess(h.queries.settings) ? h.queries.settings.value : undefined
    const saved = settings?.aiInstructions ?? ""
    return settingsSection(
      h,
      { id: "ai-title", title: t.ai, hint: t.aiHint },
      h.div.class("settings-card").children(
        h.div.class("setting-block").children(
          h.div.class("field").children(
            h.label.attr("for", "ai-instructions").children(t.aiInstructions),
            h.textarea.class("textarea", "ai-instructions").id("ai-instructions").attrs({ placeholder: t.aiPlaceholder, rows: "3", maxlength: "1000" })
              .value(draft ?? saved)
              .on("input", ({ value }) => AiStyleMessage.UpdatedText({ value }))
          ),
          draft !== null && draft !== saved && h.div.class("row-actions").children(
            h.button.class("button", "primary").attr("type", "button").on("click", AiStyleMessage.ClickedSave()).children(strings.save)
          )
        ),
        settingSwitch(h, {
          label: t.aiExistingOnly,
          hint: t.aiExistingOnlyHint,
          checked: settings?.aiExistingTagsOnly ?? false,
          onToggle: (on) => AiStyleMessage.ToggledExistingOnly({ on })
        })
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSettings.layer, SaveAiInstructions.layer, UpdateSettings.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
