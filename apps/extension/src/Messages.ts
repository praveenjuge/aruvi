import { Schema } from "effect"
import { ReturnTab } from "./Connection.ts"

export const BackgroundRequest = Schema.Union([
  Schema.TaggedStruct("Connect", { url: Schema.String, returnTab: Schema.NullOr(ReturnTab) }),
  Schema.TaggedStruct("CancelConnect", {})
])
export type BackgroundRequest = typeof BackgroundRequest.Type

export const BackgroundReply = Schema.Struct({ error: Schema.NullOr(Schema.String) })
export type BackgroundReply = typeof BackgroundReply.Type
