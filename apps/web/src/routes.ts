import { Schema } from "effect"
import { Route } from "effect/ui"

const search = { q: Schema.optional(Schema.String) }

export const AppRoute = Route.union({
  Library: Route.make("/", { search }),
  Folder: Route.make("/folders/:id", { params: { id: Schema.String }, search }),
  Later: Route.make("/later", { search }),
  Archive: Route.make("/archive", { search }),
  Trash: Route.make("/trash", { search }),
  Item: Route.make("/items/:id", { params: { id: Schema.String }, search: { edit: Schema.optional(Schema.Literal("note")) } }),
  Add: Route.make("/add"),
  Activity: Route.make("/activity"),
  Settings: Route.make("/settings"),
  Admin: Route.make("/admin"),
  SignIn: Route.make("/login"),
  SignUp: Route.make("/signup"),
  Consent: Route.make("/consent"),
  Device: Route.make("/device", { search: { user_code: Schema.optional(Schema.String) } }),
  /** Where the phone's share sheet sends a link or text, through the installed web app. */
  Share: Route.make("/share", {
    search: { url: Schema.optional(Schema.String), text: Schema.optional(Schema.String), title: Schema.optional(Schema.String) }
  }),
  NotFound: Route.make("/*")
})
export type AppRoute = typeof AppRoute.Type

