import { SessionInfo } from "@aruvi/api/SessionApi"
import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { Command, Component, Head, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { textField } from "../components/Controls.ts"
import { setupSteps } from "../components/SetupSteps.ts"
import { logo } from "../components/Logo.ts"
import { AppRoute } from "../routes.ts"
import { Reactivity } from "effect/reactivity"
import { Keys } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { strings } from "../strings.ts"

const t = strings.auth

const Secret = Schema.Redacted(Schema.String)
const noPassword = Redacted.make("")

const PasswordForm = Validation.make({
  password: {
    value: Secret,
    required: t.passwordRequired,
    rules: [[(password) => Redacted.value(password).length >= 10, t.passwordTooShort]]
  }
})

/** The admin's own account is part of setting up a new Aruvi. */
const isFirst = ({ linkFor, registration }: Pick<SessionInfo, "linkFor" | "registration">) => linkFor?.joining === true && registration === "admin"

const PasswordMessage = UiSchema.TaggedEnum({
  // Passwords travel redacted, so the message log never shows them.
  UpdatedPassword: { value: Secret },
  Submitted: {},
  /** They're signed in, and their library is opening. */
  Entering: {},
  /** The password is theirs, but signing in with it didn't work right away. */
  Saved: {},
  Failed: { message: Schema.String }
})

class ChoosePassword extends Command.Service<ChoosePassword>()("aruvi/ChoosePassword", {
  args: { token: Schema.String, email: Schema.String, joining: Schema.Boolean, first: Schema.Boolean, password: Secret },
  success: PasswordMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    const enter = (email: string, password: Redacted.Redacted<string>, first: boolean) =>
      auth.signIn({ email, password }).pipe(
        // Someone else may have used this browser, so nothing it kept for them stays.
        Effect.tap(() => Effect.sync(() => {
          navigator.serviceWorker?.controller?.postMessage({ type: "signed-out" })
          location.replace(first ? AppRoute.Setup.href() : AppRoute.Library.href({ search: {} }))
        })),
        Effect.as(PasswordMessage.Entering()),
        Effect.catch(() => Effect.as(reactivity.invalidate([Keys.session]), PasswordMessage.Saved()))
      )
    return ({ token, email, joining, first, password }) =>
      auth.choosePassword({ token, joining, password }).pipe(
        Effect.matchEffect({
          onSuccess: () => enter(email, password, first),
          onFailure: ({ message }) => Effect.succeed(PasswordMessage.Failed({ message }))
        })
      )
  }))
}

/**
 * Where a link from an email leads: someone chooses their password, their first
 * or a new one, and is in.
 */
export const PasswordPage = Html.component({
  name: "PasswordPage",
  props: Schema.Struct({ token: Schema.String, linkFor: SessionInfo.fields.linkFor, registration: SessionInfo.fields.registration }),
  model: Schema.Struct({ form: PasswordForm.State, submitting: Schema.Boolean, error: Schema.NullOr(Schema.String), saved: Schema.Boolean }),
  message: PasswordMessage
}).make({
  init: () => ({ form: PasswordForm.init({ password: noPassword }), submitting: false, error: null, saved: false }),
  update: {
    UpdatedPassword: ($, { value }) => $.evolve({ form: PasswordForm.change("password", value) }),
    Submitted: ($) => {
      const { token, linkFor } = $.props
      if ($.model.submitting || linkFor === null) return $.model
      const form = PasswordForm.submit($.model.form)
      return Option.match(PasswordForm.validate(form).value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: ({ password }) => $.evolve({ form: () => form, submitting: true, error: null }).run(ChoosePassword.make({ token, ...linkFor, first: isFirst($.props), password }))
      })
    },
    Entering: ($) => $.evolve({ form: PasswordForm.change("password", noPassword) }),
    Saved: ($) => $.evolve({ form: PasswordForm.change("password", noPassword), submitting: false, saved: true }),
    Failed: ($, { message }) => $.evolve({ submitting: false, error: message })
  },
  head: () => [Head.title(t.chooseTitle)],
  view: (h, model) => {
    const { linkFor, registration } = h.props
    const { password } = PasswordForm.validate(model.form).fields
    const form = () =>
      Form(h, {
        onEmit: () => PasswordMessage.Submitted(),
        view: (form) =>
          form.root(h.form).children(
            textField(h, {
              key: "password",
              label: t.password,
              hint: password._tag !== "Invalid" ? t.passwordTooShort : undefined,
              type: "password",
              value: Redacted.value(password.value),
              check: password,
              autocomplete: "new-password",
              onUpdate: (value) => PasswordMessage.UpdatedPassword({ value: Redacted.make(value) })
            }),
            model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
            Button(h, {
              element: h.button.class("button", "primary", "block"),
              props: { type: "submit", disabled: model.submitting, focusableWhenDisabled: true }
            }).children(model.submitting ? t.passwordSaving : t.passwordSave)
          )
      })
    const choosing = !model.saved && (linkFor !== null || model.submitting)
    const link = (href: string, text: string) => h.p.class("alt").children(h.a.attr("href", href).children(text))
    if (choosing && isFirst(h.props) && linkFor !== null) {
      return setupSteps(h, { current: 3, title: t.chooseTitle }, h.p.class("muted").children(t.linkFor(linkFor.email)), form())
    }
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        h.header(
          logo(h),
          h.h1(t.chooseTitle),
          choosing && linkFor !== null && h.p.class("muted").children(t.linkFor(linkFor.email))
        ),
        model.saved
          ? h.p.class("notice").attr("role", "status").children(t.passwordSaved)
          : choosing ? form() : h.p.class("notice").children(t.linkUsed),
        // Which of the two the link was for is gone with it.
        !choosing && !model.saved && link(AppRoute.Password.href({ search: {} }), t.forgot),
        !choosing && !model.saved && registration !== "closed" && link(AppRoute.SignUp.href(), t.signUpInstead),
        link(AppRoute.SignIn.href(), model.saved ? t.signIn : t.signInInstead)
      )
    )
  }
}).pipe(
  Component.provide(ChoosePassword.layer.pipe(Layer.provide(AuthClient.layer)))
)
