import { Schema } from "effect"
import { Route } from "effect/ui"

const search = { q: Schema.optional(Schema.String) }

export const SettingsSection = Schema.Literals(["account", "connections", "automation", "data", "activity", "people", "system"])
export type SettingsSection = typeof SettingsSection.Type

const settings = (section: SettingsSection) => ({ _tag: "SettingsPage" as const, params: { section }, search: {} })

export const AppRoute = Route.union(
  {
    Library: Route.make("/", { search }),
    Folders: Route.make("/folders"),
    Tags: Route.make("/tags"),
    Folder: Route.make("/folders/:id", { params: { id: Schema.String }, search }),
    Pinned: Route.make("/pinned", { search }),
    Later: Route.make("/later", { search }),
    Archive: Route.make("/archive", { search }),
    Trash: Route.make("/trash", { search }),
    Shuffle: Route.make("/shuffle"),
    Item: Route.make("/items/:id", { params: { id: Schema.String }, search: { edit: Schema.optional(Schema.Literal("note")) } }),
    Add: Route.make("/add"),
    Settings: Route.make("/settings"),
    SettingsPage: Route.make("/settings/:section", { params: { section: SettingsSection } }),
    SignIn: Route.make("/login"),
    SignUp: Route.make("/signup"),
    /** With the token of a link from an email, choose a password: the first, or a new one. Without, ask for such an email. */
    Password: Route.make("/password", { search: { token: Schema.optional(Schema.String) } }),
    Setup: Route.make("/setup"),
    Consent: Route.make("/consent"),
    Device: Route.make("/device", { search: { user_code: Schema.optional(Schema.String) } }),
    Share: Route.make("/share", {
      search: { url: Schema.optional(Schema.String), text: Schema.optional(Schema.String), title: Schema.optional(Schema.String) }
    }),
    NotFound: Route.make("/*")
  },
  Route.redirect("/activity", () => settings("activity")),
  Route.redirect("/admin", () => settings("people")),
  Route.redirect("/settings/admin", () => settings("people")),
  Route.redirect("/settings/rules", () => settings("automation")),
  Route.redirect("/settings/feeds", () => settings("automation")),
  Route.redirect("/settings/tags", () => ({ _tag: "Tags" as const, params: {}, search: {} })),
  Route.redirect("/settings/keyboard", () => settings("account"))
)
export type AppRoute = typeof AppRoute.Type
