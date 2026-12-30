import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { User } from "./domain/User.ts"

export const SessionInfo = Schema.Struct({
  user: Schema.NullOr(User),
  /** Whether this visitor can make an account: the first one, once the owner set a password on Cloudflare, or because the admin lets anyone join. */
  signupOpen: Schema.Boolean,
  firstRun: Schema.Boolean,
  /** Whose password a personal link chooses, while the link works. */
  linkFor: Schema.NullOr(Schema.String)
})
export type SessionInfo = typeof SessionInfo.Type

export class SessionApi extends HttpApiGroup.make("session")
  .add(HttpApiEndpoint.get("get", "/", {
    /** `link` is a personal link's token. */
    query: { link: Schema.optional(Schema.String) },
    success: SessionInfo
  }))
  .prefix("/api/v1/session")
{}
