import { Schema } from "effect"

export const Role = Schema.Literals(["admin", "member"])
export type Role = typeof Role.Type

export const User = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Role
})
export type User = typeof User.Type

/** Who made a change: the person themselves, or an agent they signed in. */
export const Actor = Schema.Union([
  Schema.TaggedStruct("Person", { source: Schema.Literals(["web", "rest"]) }),
  Schema.TaggedStruct("Agent", {
    clientId: Schema.String,
    clientName: Schema.String,
    source: Schema.Literals(["rest", "mcp"]),
    /** Limited to reading: any change is refused. */
    readOnly: Schema.optional(Schema.Boolean)
  })
])
export type Actor = typeof Actor.Type
