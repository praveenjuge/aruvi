import { Schema } from "effect"
import { Route } from "effect/ui"

const search = { q: Schema.optional(Schema.String) }

/** Settings has a page per topic; the general one lives at `/settings` itself. */
export const SettingsSection = Schema.Literals(["connections", "data", "activity", "tags", "rules", "feeds", "keyboard", "admin"])
export type SettingsSection = typeof SettingsSection.Type

export const AppRoute = Route.union(
  {
    Library: Route.make("/", { search }),
    Folder: Route.make("/folders/:id", { params: { id: Schema.String }, search }),
    Pinned: Route.make("/pinned", { search }),
    Later: Route.make("/later", { search }),
    Archive: Route.make("/archive", { search }),
    Trash: Route.make("/trash", { search }),
    /** Old saves to keep or let go, one at a time, and highlights to look back on. */
    Shuffle: Route.make("/shuffle"),
    Item: Route.make("/items/:id", { params: { id: Schema.String }, search: { edit: Schema.optional(Schema.Literal("note")) } }),
    Add: Route.make("/add"),
    Settings: Route.make("/settings"),
    SettingsPage: Route.make("/settings/:section", { params: { section: SettingsSection } }),
    SignIn: Route.make("/login"),
    SignUp: Route.make("/signup"),
    /** With the token of a link from an email, choose a password: the first, or a new one. Without, ask for such an email. */
    Password: Route.make("/password", { search: { token: Schema.optional(Schema.String) } }),
    /** The rest of a new Aruvi's setup, once its admin has signed in. */
    Setup: Route.make("/setup"),
    Consent: Route.make("/consent"),
    Device: Route.make("/device", { search: { user_code: Schema.optional(Schema.String) } }),
    /** Where the phone's share sheet sends a link or text, through the installed web app. */
    Share: Route.make("/share", {
      search: { url: Schema.optional(Schema.String), text: Schema.optional(Schema.String), title: Schema.optional(Schema.String) }
    }),
    NotFound: Route.make("/*")
  },
  // Activity and Admin were pages of their own before they moved into Settings.
  Route.redirect("/activity", () => ({ _tag: "SettingsPage", params: { section: "activity" }, search: {} })),
  Route.redirect("/admin", () => ({ _tag: "SettingsPage", params: { section: "admin" }, search: {} }))
)
export type AppRoute = typeof AppRoute.Type
