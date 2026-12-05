import { assert, describe, it } from "@effect/vitest"
import { Effect, Redacted } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Form, FormEvents } from "effect/ui/kit"
import { Locator, Story } from "effect/ui/testing"
import { AuthEvents, AuthMessage, AuthPage, SignIn, SignUp } from "../src/pages/AuthPage.ts"
import { strings } from "../src/strings.ts"

const t = strings.auth
const signIn = { mode: "signIn", firstRun: false, signupOpen: true } as const
const signUp = { mode: "signUp", firstRun: false, signupOpen: true } as const

const email = HtmlLocator.role("textbox", { name: t.email })
const name = HtmlLocator.role("textbox", { name: t.name })
// A password input has no textbox role, so it's found by its label.
const password = HtmlLocator.label(t.password)
// A Scene doesn't run the kit Form's own submit handling, so the test sends
// what it emits. The page reads its fields from the Model, not the payload.
const submitted = FormEvents.Submitted({ fields: {}, entries: [] })

describe("AuthPage", () => {
  it.effect("signs up only once every field passes, with the password redacted", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, signUp)
      s.send(AuthMessage.UpdatedField({ name: "name", value: "Ada" }))
        .send(AuthMessage.UpdatedField({ name: "email", value: " ada@example.com " }))
        // Nine characters: one short of what the server accepts.
        .send(AuthMessage.UpdatedPassword({ value: Redacted.make("123456789") }))
        .send(AuthMessage.SubmittedForm())
      assert.deepStrictEqual(s.pending, [])
      assert.isFalse(s.model.submitting)

      s.send(AuthMessage.UpdatedPassword({ value: Redacted.make("1234567890") }))
        .send(AuthMessage.SubmittedForm())
        .expectExact(SignUp)
      const args = s.pending[0]!.command.args as { name: string; email: string; password: Redacted.Redacted<string> }
      assert.strictEqual(args.email, "ada@example.com")
      assert.isTrue(Redacted.isRedacted(args.password))
      assert.strictEqual(Redacted.value(args.password), "1234567890")

      // A second submit while the first runs issues nothing.
      s.keepPending(SignUp).send(AuthMessage.SubmittedForm())
      assert.strictEqual(s.pending.length, 1)

      s.resolve(SignUp, AuthMessage.SucceededAuth()).emitted(AuthEvents.Authenticated())
      // Once signed in, the form lets go of the password.
      assert.strictEqual(Redacted.value(s.model.form.values.password), "")
    }))

  it.effect("signs in with a short password, which only sign-up checks", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, signIn)
      s.send(AuthMessage.UpdatedField({ name: "email", value: "ada@example.com" }))
        .send(AuthMessage.UpdatedPassword({ value: Redacted.make("short") }))
        .send(AuthMessage.SubmittedForm())
        .expectExact(SignIn)
        .resolve(SignIn, AuthMessage.FailedAuth({ message: "Invalid email or password" }))
      assert.isFalse(s.model.submitting)
      assert.strictEqual(s.model.error, "Invalid email or password")
    }))

  it.effect("shows what each field needs after an empty submit", () =>
    Effect.gen(function*() {
      const s = yield* HtmlScene.make(AuthPage, signUp)
      s.childEmit(Form, submitted)
        .expect(name).toHaveAttributes({ "aria-invalid": "true" })
        .expect(Locator.text(t.nameRequired)).toExist()
        .expect(Locator.text(t.emailRequired)).toExist()
        .expect(Locator.text(t.passwordRequired)).toExist()
        // Fixing a field clears its error without another submit.
        .type(email, "not an email")
        .expect(Locator.text(t.emailRequired)).toBeAbsent()
        .expect(Locator.text(t.emailInvalid)).toExist()
        .type(name, "Ada")
        .expect(name).toHaveAttributes({ "aria-invalid": false })
    }))

  it.effect("shows the server's answer when signing in fails", () =>
    Effect.gen(function*() {
      const s = yield* HtmlScene.make(AuthPage, signIn)
      s.type(email, "ada@example.com")
        .type(password, "a-long-password")
        .childEmit(Form, submitted)
        .expectExact(SignIn)
        .resolve(SignIn, AuthMessage.FailedAuth({ message: "Invalid email or password" }))
        .expect(HtmlLocator.role("alert")).toHaveText("Invalid email or password")
    }))
})
