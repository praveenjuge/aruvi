import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { User } from "./domain/User.ts"

export const SessionInfo = Schema.Struct({
  user: Schema.NullOr(User),
  signupOpen: Schema.Boolean,
  firstRun: Schema.Boolean
})
export type SessionInfo = typeof SessionInfo.Type

export class SessionApi extends HttpApiGroup.make("session")
  .add(HttpApiEndpoint.get("get", "/", {
    // With an invite link's token, `signupOpen` says whether that link still works.
    query: { invite: Schema.optional(Schema.String) },
    success: SessionInfo
  }))
  .prefix("/api/v1/session")
{}
