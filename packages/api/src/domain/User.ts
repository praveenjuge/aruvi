import { Schema } from "effect"

export const Role = Schema.Literals(["admin", "member"])
export type Role = typeof Role.Type

export const User = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Role
})
export type User = typeof User.Type

/** Who made a change: the person themselves, an agent they signed in, or Aruvi for them. */
export const Actor = Schema.Union([
  Schema.TaggedStruct("Person", { source: Schema.Literals(["web", "rest"]) }),
  Schema.TaggedStruct("Agent", {
    clientId: Schema.String,
    clientName: Schema.String,
    source: Schema.Literals(["rest", "mcp"]),
    /** Limited to reading: any change is refused. */
    readOnly: Schema.optional(Schema.Boolean)
  }),
  /** Aruvi itself, acting on the person's behalf: a rule they made, or a feed they follow. */
  Schema.TaggedStruct("System", { name: Schema.String, source: Schema.Literals(["rules", "feeds", "reminders"]) })
])
export type Actor = typeof Actor.Type

/** Where an item came from, as items record it: agents' and Aruvi's own saves count as the API's. */
export const itemSource = (actor: Actor): "web" | "rest" | "mcp" =>
  actor._tag === "System" ? "rest" : actor.source
