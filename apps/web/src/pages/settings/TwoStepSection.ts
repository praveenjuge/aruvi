import { Effect, Layer, Redacted, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { textField } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { AuthClient } from "../../services/AuthClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText } from "../../services/Commands.ts"
import { strings } from "../../strings.ts"

const t = strings.settings

/** Whether this account asks for a code after the password. */
class TwoStepStatus extends Query.Service<TwoStepStatus>()("aruvi/TwoStepStatus", {
  success: Schema.Boolean,
  staleTime: "5 minutes",
  reactivityKeys: () => ["two-step"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return () =>
      Effect.promise(() => auth.client.getSession({ query: { disableCookieCache: true } })).pipe(
        Effect.map(({ data }) => (data?.user as { twoFactorEnabled?: boolean | null } | undefined)?.twoFactorEnabled === true)
      )
  }))
}

const Action = Schema.Literals(["enable", "disable", "codes"])
type Action = typeof Action.Type

const Secret = Schema.Redacted(Schema.String)

const TwoStepMessage = UiSchema.TaggedEnum({
  Clicked: { action: Action },
  UpdatedPassword: { value: Secret },
  UpdatedCode: { value: Schema.String },
  SubmittedPassword: {},
  SubmittedCode: {},
  ClickedCancel: {},
  ClickedCopyCodes: {},
  ClickedCopyKey: {},
  Started: { uri: Schema.String, codes: Schema.Array(Schema.String) },
  GotCodes: { codes: Schema.Array(Schema.String) },
  Finished: {},
  Failed: { message: Schema.String }
})

const failed = (error: { readonly message: string }) => TwoStepMessage.Failed({ message: error.message })

class RunTwoStep extends Command.Service<RunTwoStep>()("aruvi/RunTwoStep", {
  args: { action: Action, password: Secret },
  success: TwoStepMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ action, password }) =>
      action === "enable"
        ? auth.enableTwoStep(password).pipe(Effect.match({
          onSuccess: ({ totpURI, backupCodes }) => TwoStepMessage.Started({ uri: totpURI, codes: backupCodes }),
          onFailure: failed
        }))
        : action === "codes"
        ? auth.newBackupCodes(password).pipe(Effect.match({ onSuccess: (codes) => TwoStepMessage.GotCodes({ codes }), onFailure: failed }))
        : auth.disableTwoStep(password).pipe(
          Effect.tap(() => reactivity.invalidate(["two-step"])),
          Effect.tap(() => changes.notify(t.twoStepTurnedOff)),
          Effect.match({ onSuccess: () => TwoStepMessage.Finished(), onFailure: failed })
        )
  }))
}

class ConfirmTwoStep extends Command.Service<ConfirmTwoStep>()("aruvi/ConfirmTwoStep", {
  args: { code: Schema.String },
  success: TwoStepMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ code }) =>
      auth.confirmTwoStep(code).pipe(
        Effect.tap(() => reactivity.invalidate(["two-step"])),
        Effect.tap(() => changes.notify(t.twoStepTurnedOn)),
        Effect.match({ onSuccess: () => TwoStepMessage.Finished(), onFailure: failed })
      )
  }))
}

/** The key people type into an app that can't open links, in groups of four. */
const keyOf = (uri: string) => (URL.parse(uri)?.searchParams.get("secret") ?? "").replace(/(.{4})/g, "$1 ").trim()

const codesList = <M>(h: Html.H<M>, codes: ReadonlyArray<string>, copy: M) =>
  h.div.class("secret-box").children(
    h.p.class("setting-hint").children(t.backupCodesHint),
    h.ul.class("backup-codes").children(codes.map((code) => h.li.key(code).children(h.code(code)))),
    h.div.children(h.button.class("button", "small").attr("type", "button").on("click", copy).children(icon(h, "copy"), t.copyCodes))
  )

/**
 * Two-step sign-in: after the password, a code from an authenticator app.
 * Turning it on shows the app's key and backup codes, and finishes once a
 * code from the app checks out. Every change asks for the password.
 */
export const TwoStepSection = Html.component({
  name: "TwoStepSection",
  model: Schema.Struct({
    action: Schema.NullOr(Action),
    password: Secret,
    code: Schema.String,
    uri: Schema.NullOr(Schema.String),
    codes: Schema.Array(Schema.String),
    error: Schema.NullOr(Schema.String)
  }),
  message: TwoStepMessage,
  queries: { on: { query: TwoStepStatus, args: () => ({}) } }
}).make({
  init: () => ({ action: null, password: Redacted.make(""), code: "", uri: null, codes: [], error: null }),
  update: {
    Clicked: ($, { action }) => $.evolve({ action, password: Redacted.make(""), code: "", uri: null, codes: [], error: null }),
    UpdatedPassword: ($, { value }) => $.evolve({ password: value }),
    UpdatedCode: ($, { value }) => $.evolve({ code: value }),
    SubmittedPassword: ($) =>
      $.model.action === null || Redacted.value($.model.password) === ""
        ? $.evolve({ error: strings.auth.passwordRequired })
        : $.evolve({ error: null }).run(RunTwoStep.make({ action: $.model.action, password: $.model.password })),
    SubmittedCode: ($) =>
      $.model.code.trim() === ""
        ? $.evolve({ error: strings.auth.codeRequired })
        : $.evolve({ error: null }).run(ConfirmTwoStep.make({ code: $.model.code.trim() })),
    // The password goes as soon as it has done its job.
    Started: ($, { uri, codes }) => $.evolve({ uri, codes, password: Redacted.make("") }),
    GotCodes: ($, { codes }) => $.evolve({ codes, password: Redacted.make("") }),
    Finished: ($) => $.evolve({ action: null, password: Redacted.make(""), code: "", uri: null, codes: [], error: null }),
    ClickedCancel: ($) => $.evolve({ action: null, password: Redacted.make(""), code: "", uri: null, codes: [], error: null }),
    ClickedCopyCodes: ($) => $.run(CopyText.make({ text: $.model.codes.join("\n"), done: t.copied })),
    ClickedCopyKey: ($) => $.model.uri === null ? $ : $.run(CopyText.make({ text: keyOf($.model.uri).replace(/ /g, ""), done: t.copied })),
    Failed: ($, { message }) => $.evolve({ error: message })
  },
  view: (h, model) => {
    const busy = h.isRunning(RunTwoStep) || h.isRunning(ConfirmTwoStep)
    const cancel = h.button.class("button", "quiet").attr("type", "button").on("click", TwoStepMessage.ClickedCancel()).children(t.cancel)
    const body = () => {
      // Setting up: the app's key, the backup codes, then a code to finish.
      if (model.uri !== null) {
        return h.div.class("stack").children(
          h.div.class("secret-box").children(
            h.p.class("setting-hint").children(t.twoStepScan),
            h.div.class("inline-form").children(
              h.code.class("secret-value").children(keyOf(model.uri)),
              h.button.class("button", "small").attr("type", "button").on("click", TwoStepMessage.ClickedCopyKey()).children(icon(h, "copy"), t.copy),
              h.a.class("button", "small").attr("href", model.uri).children(t.twoStepOpenApp)
            )
          ),
          codesList(h, model.codes, TwoStepMessage.ClickedCopyCodes()),
          h.form.class("inline-form").on("submit", TwoStepMessage.SubmittedCode()).children(
            textField(h, {
              key: "two-step-code",
              label: t.twoStepCode,
              hideLabel: true,
              placeholder: t.twoStepCode,
              autocomplete: "one-time-code",
              value: model.code,
              onUpdate: (value) => TwoStepMessage.UpdatedCode({ value })
            }),
            h.button.class("button", "primary").attr("type", "submit").disabled(busy).children(t.twoStepFinish),
            cancel
          )
        )
      }
      if (model.codes.length > 0) {
        return h.div.class("stack").children(
          codesList(h, model.codes, TwoStepMessage.ClickedCopyCodes()),
          h.div.children(h.button.class("button").attr("type", "button").on("click", TwoStepMessage.Finished()).children(t.done))
        )
      }
      if (model.action !== null) {
        return h.form.class("inline-form").on("submit", TwoStepMessage.SubmittedPassword()).children(
          textField(h, {
            key: "two-step-password",
            label: t.twoStepPassword,
            hideLabel: true,
            placeholder: t.twoStepPassword,
            type: "password",
            autocomplete: "current-password",
            value: Redacted.value(model.password),
            onUpdate: (value) => TwoStepMessage.UpdatedPassword({ value: Redacted.make(value) })
          }),
          h.button.class("button", model.action === "disable" && "danger").attr("type", "submit").disabled(busy)
            .children(model.action === "disable" ? t.twoStepTurnOff : t.continue),
          cancel
        )
      }
      return AsyncResult.match(h.queries.on, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
        onSuccess: ({ value: on }) =>
          on
            ? h.ul.class("plain-list").children(h.li.class("plain-row").children(
              h.span.class("row-icon").children(icon(h, "shield")),
              h.span.class("setting-text").children(
                h.span.class("setting-title").children(t.twoStepIsOn),
                h.span.class("setting-hint").children(t.twoStepIsOnHint)
              ),
              h.button.class("button", "small").attr("type", "button").on("click", TwoStepMessage.Clicked({ action: "codes" })).children(t.newBackupCodes),
              h.button.class("button", "small", "danger").attr("type", "button").on("click", TwoStepMessage.Clicked({ action: "disable" })).children(t.twoStepTurnOff)
            ))
            : h.div.children(
              h.button.class("button").attr("type", "button").on("click", TwoStepMessage.Clicked({ action: "enable" })).children(icon(h, "shield"), t.twoStepTurnOn)
            )
      })
    }
    return h.section.class("card-section").attr("aria-labelledby", "two-step-title").children(
      h.div.class("section-intro").children(h.h2.id("two-step-title").children(t.twoStep), h.p.class("setting-hint").children(t.twoStepHint)),
      body(),
      model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(TwoStepStatus.layer, RunTwoStep.layer, ConfirmTwoStep.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(AuthClient.layer)
    )
  )
)
