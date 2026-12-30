import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { User } from "./domain/User.ts"

export const SessionInfo = Schema.Struct({
  user: Schema.NullOr(User),
  /** Who can make an account: only the admin until they have one, then anyone while the admin allows it and there's room, or nobody. */
  registration: Schema.Literals(["admin", "open", "closed"]),
  /** Whether Aruvi can send emails: `missing` when the owner hasn't filled in the addresses, `refused` when Cloudflare turned the last one down. */
  email: Schema.Literals(["ready", "missing", "refused"]),
  /** Whose password a link from an email chooses, while it works, and whether that makes their account. */
  linkFor: Schema.NullOr(Schema.Struct({ email: Schema.String, joining: Schema.Boolean }))
})
export type SessionInfo = typeof SessionInfo.Type

export class SessionApi extends HttpApiGroup.make("session")
  .add(HttpApiEndpoint.get("get", "/", {
    /** `link` is the token of a link from an email. */
    query: { link: Schema.optional(Schema.String) },
    success: SessionInfo
  }))
  .prefix("/api/v1/session")
{}
