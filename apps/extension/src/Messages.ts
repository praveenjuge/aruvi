import { Schema } from "effect"
import { ReturnTab } from "./Connection.ts"

/** What the popup asks the background, which outlives the popup while the person approves in a tab. */
export const BackgroundRequest = Schema.Union([
  Schema.TaggedStruct("Connect", { url: Schema.String, returnTab: Schema.NullOr(ReturnTab) }),
  Schema.TaggedStruct("CancelConnect", {})
])
export type BackgroundRequest = typeof BackgroundRequest.Type

/** The background's answer: done, or what went wrong in words for the person. */
export const BackgroundReply = Schema.Struct({ error: Schema.NullOr(Schema.String) })
export type BackgroundReply = typeof BackgroundReply.Type
