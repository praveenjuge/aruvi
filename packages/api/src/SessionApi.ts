import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { User } from "./domain/User.ts"

export const SessionInfo = Schema.Struct({
  user: Schema.NullOr(User),
  /** Whether this visitor can make an account: the first one, with an invite link, or because the admin lets anyone join. */
  signupOpen: Schema.Boolean,
  firstRun: Schema.Boolean,
  /** Whether the first sign-up asks for the setup password, or can't happen until the owner sets one. */
  setup: Schema.Literals(["password", "missing"]),
  /** The email a reset link is for, while the link works. */
  resetFor: Schema.NullOr(Schema.String)
})
export type SessionInfo = typeof SessionInfo.Type

export class SessionApi extends HttpApiGroup.make("session")
  .add(HttpApiEndpoint.get("get", "/", {
    // With an invite link's token, `signupOpen` says only whether that link still works.
    query: { invite: Schema.optional(Schema.String), reset: Schema.optional(Schema.String) },
    success: SessionInfo
  }))
  .prefix("/api/v1/session")
{}
