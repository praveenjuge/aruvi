import { assert, describe, it } from "@effect/vitest"
import { Effect, Redacted } from "effect"
import { Story } from "effect/ui/testing"
import { DataMessage, DeleteAccount, YourData } from "../src/components/YourData.ts"

describe("YourData", () => {
  it.effect("asks for the password, shows a wrong one on the field, and forgets it on cancel", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(YourData, {})
      s.send(DataMessage.ClickedDelete()).send(DataMessage.SubmittedDelete())
      // An empty password never reaches the server.
      assert.deepStrictEqual(s.pending, [])

      s.send(DataMessage.UpdatedPassword({ value: Redacted.make("wrong-password") }))
        .send(DataMessage.SubmittedDelete())
        .expectExact(DeleteAccount)
        .resolve(DeleteAccount, DataMessage.FailedDelete({ message: "Invalid password" }))
      assert.deepStrictEqual(s.model.form.rejected, { password: ["Invalid password"] })
      assert.isFalse(s.model.deleting)

      s.send(DataMessage.ClickedCancel())
      assert.isFalse(s.model.confirming)
      assert.strictEqual(Redacted.value(s.model.form.values.password), "")
      assert.isFalse(s.model.form.submitted)
    }))
})
