import { Effect, Layer, Schema } from "effect"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Input } from "effect/ui/kit"
import { settingSwitch } from "../components/Controls.ts"
import { logo } from "../components/Logo.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { strings } from "../strings.ts"

const t = strings.device

const Request = Schema.Struct({ userCode: Schema.String, clientName: Schema.String, host: Schema.NullOr(Schema.String) })

const Step = Schema.Union([
  Schema.TaggedStruct("Enter", {}),
  Schema.TaggedStruct("Confirm", { request: Request, mine: Schema.Boolean }),
  Schema.TaggedStruct("Done", { approved: Schema.Boolean })
])

const DeviceMessage = UiSchema.TaggedEnum({
  UpdatedCode: { value: Schema.String },
  SubmittedCode: {},
  FoundRequest: { request: Request },
  ToggledMine: { mine: Schema.Boolean },
  ClickedApprove: {},
  ClickedDeny: {},
  Finished: { approved: Schema.Boolean },
  Failed: { message: Schema.String }
})

const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "")

class LookUp extends Command.Service<LookUp>()("aruvi/LookUpDevice", { args: { userCode: Schema.String }, success: DeviceMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return ({ userCode }) =>
      auth.lookupDevice(userCode).pipe(
        Effect.flatMap((found): Effect.Effect<typeof DeviceMessage.Type> => {
          if (found === null || found.status !== "pending") return Effect.succeed(DeviceMessage.Failed({ message: t.notPending }))
          const clientId = found.client_id ?? ""
          return auth.publicClient(clientId).pipe(
            Effect.orElseSucceed(() => null),
            Effect.map((client) =>
              DeviceMessage.FoundRequest({
                request: { userCode, clientName: client?.client_name ?? clientId, host: (URL.parse(clientId) ?? URL.parse(client?.client_uri ?? ""))?.host ?? null }
              })
            )
          )
        }),
        Effect.orElseSucceed(() => DeviceMessage.Failed({ message: t.notFound }))
      )
  }))
}

class Decide extends Command.Service<Decide>()("aruvi/DecideDevice", {
  args: { userCode: Schema.String, approve: Schema.Boolean },
  success: DeviceMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return ({ userCode, approve }) =>
      (approve ? auth.approveDevice(userCode) : auth.denyDevice(userCode)).pipe(
        Effect.as(DeviceMessage.Finished({ approved: approve })),
        Effect.catch((error) => Effect.succeed(DeviceMessage.Failed({ message: error.message })))
      )
  }))
}

export const DevicePage = Html.component({
  name: "DevicePage",
  props: Schema.Struct({ userCode: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({ code: Schema.String, step: Step, error: Schema.NullOr(Schema.String) }),
  message: DeviceMessage
}).make({
  init: ($) => {
    const code = $.props.userCode ?? ""
    const step = $.set({ code, step: { _tag: "Enter" as const }, error: null })
    return code === "" ? step : step.run(LookUp.make({ userCode: normalizeCode(code) }))
  },
  update: ($, message) =>
    DeviceMessage.match(message, {
      UpdatedCode: ({ value }) => $.evolve({ code: value }),
      SubmittedCode: () =>
        normalizeCode($.model.code) === ""
          ? $.model
          : $.evolve({ error: null }).run(LookUp.make({ userCode: normalizeCode($.model.code) })),
      FoundRequest: ({ request }) => $.evolve({ step: { _tag: "Confirm", request, mine: false }, error: null }),
      ToggledMine: ({ mine }) => $.model.step._tag === "Confirm" ? $.evolve({ step: { ...$.model.step, mine } }) : $.model,
      ClickedApprove: () =>
        $.model.step._tag === "Confirm" && $.model.step.mine ? $.run(Decide.make({ userCode: $.model.step.request.userCode, approve: true })) : $.model,
      ClickedDeny: () =>
        $.model.step._tag === "Confirm" ? $.run(Decide.make({ userCode: $.model.step.request.userCode, approve: false })) : $.model,
      Finished: ({ approved }) => $.evolve({ step: { _tag: "Done", approved } }),
      Failed: ({ message }) => $.evolve({ error: message, step: { _tag: "Enter" } })
    }),
  head: () => [Head.title(t.title)],
  view: (h, model) => {
    const busy = h.isRunning(LookUp) || h.isRunning(Decide)
    const step = model.step
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        logo(h),
        step._tag === "Done"
          ? h.header(h.h1(step.approved ? t.approvedTitle : t.deniedTitle))
          : step._tag === "Confirm"
          ? [
            h.header(
              h.h1(t.confirm(step.request.clientName)),
              step.request.host !== null && h.p.class("muted").children(strings.consent.from(step.request.host))
            ),
            h.p.class("notice").children(t.caution),
            // The same code is on the person's other screen; matching them is the check.
            h.p.class("device-code").attr("aria-label", t.code).children(step.request.userCode),
            h.ul.class("consent-list").children(h.li(strings.consent.can.read), h.li(strings.consent.can.change)),
            settingSwitch(h, { label: t.mine, checked: step.mine, disabled: busy, onToggle: (mine) => DeviceMessage.ToggledMine({ mine }) }),
            h.div.class("consent-actions").children(
              h.button.class("button").attr("type", "button").disabled(busy).on("click", DeviceMessage.ClickedDeny()).children(t.deny),
              h.button.class("button", "primary").attr("type", "button").disabled(busy || !step.mine).on("click", DeviceMessage.ClickedApprove()).children(t.approve)
            )
          ]
          : [
            h.header(h.h1(t.title)),
            h.form.on("submit", DeviceMessage.SubmittedCode()).children(
              h.div.class("field").children(
                h.label.attr("for", "user-code").children(t.code),
                Input(h, {
                  element: h.input.class("input", "code-input").id("user-code").attrs({ autocomplete: "one-time-code", autocapitalize: "characters", spellcheck: "false", required: "" }),
                  props: { value: model.code },
                  onUpdate: ({ value }) => DeviceMessage.UpdatedCode({ value })
                })
              ),
              h.button.class("button", "primary", "block").attr("type", "submit").disabled(busy).children(t.continue)
            )
          ],
        model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
      )
    )
  }
}).pipe(Component.provide(Layer.mergeAll(LookUp.layer, Decide.layer).pipe(Layer.provide(AuthClient.layer))))
