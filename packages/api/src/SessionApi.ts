import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { User } from "./domain/User.ts"

const AddressState = Schema.Literals(["ready", "missing", "invalid"])

export const SessionInfo = Schema.Struct({
  api: Schema.Finite,
  user: Schema.NullOr(User),
  registration: Schema.Literals(["admin", "open", "closed"]),
  /** Whether Aruvi can send emails: `missing` when the owner hasn't filled in the addresses, `refused` when Cloudflare turned the last one down. */
  email: Schema.Literals(["ready", "missing", "refused"]),
  /** Which of the two addresses still needs the owner, never what they are. Nothing once both are there. */
  addresses: Schema.NullOr(Schema.Struct({ admin: AddressState, from: AddressState })),
  linkFor: Schema.NullOr(Schema.Struct({ email: Schema.String, joining: Schema.Boolean }))
}).annotate({ identifier: "SessionInfo" })
export type SessionInfo = typeof SessionInfo.Type

export class SessionApi extends HttpApiGroup.make("session")
  .add(HttpApiEndpoint.get("get", "/", {
    query: { link: Schema.optional(Schema.String) },
    success: SessionInfo
  }))
  .prefix("/api/v1/session")
{}
