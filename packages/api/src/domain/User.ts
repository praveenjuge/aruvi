import { Schema } from "effect"

export const Role = Schema.Literals(["admin", "member"])
export type Role = typeof Role.Type

/** The role a stored value stands for. Anything unknown is a member, so a mistake never makes an admin. */
export const roleOf = (stored: string | null | undefined): Role => stored === "admin" ? "admin" : "member"

export const User = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Role
}).annotate({ identifier: "User" })
export type User = typeof User.Type

export const Actor = Schema.Union([
  Schema.TaggedStruct("Person", { source: Schema.Literals(["web", "rest"]) }),
  Schema.TaggedStruct("Agent", {
    clientId: Schema.String,
    clientName: Schema.String,
    source: Schema.Literals(["rest", "mcp"]),
    readOnly: Schema.optional(Schema.Boolean)
  }),
  Schema.TaggedStruct("System", { name: Schema.String, source: Schema.Literals(["rules", "feeds", "reminders"]) })
])
export type Actor = typeof Actor.Type

/** The client id a personal API token goes by. */
export const TOKEN_CLIENT = "token:"

/** Where an item came from, as items record it: agents' and Aruvi's own saves count as the API's. */
export const itemSource = (actor: Actor): "web" | "rest" | "mcp" =>
  actor._tag === "System" ? "rest" : actor.source
