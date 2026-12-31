import { type AppRoute, SettingsSection } from "../../web/src/routes.ts"

/** Every page of the app, so checks that go through them all can't miss one. A new route doesn't compile until it's here. */
const pages = {
  Library: ["/", "/?q=river"],
  Folders: ["/folders"],
  Tags: ["/tags"],
  Folder: ["/folders/{folder}"],
  Pinned: ["/pinned"],
  Later: ["/later"],
  Archive: ["/archive"],
  Trash: ["/trash"],
  Shuffle: ["/shuffle"],
  Item: ["/items/{item}"],
  Add: ["/add"],
  Settings: ["/settings"],
  SettingsPage: SettingsSection.literals.map((section) => `/settings/${section}`),
  SignIn: "signed out",
  SignUp: "signed out",
  Password: "signed out",
  Setup: ["/setup"],
  Consent: ["/consent"],
  Device: ["/device"],
  Share: ["/share"],
  NotFound: ["/nowhere"]
} satisfies Record<AppRoute["_tag"], ReadonlyArray<string> | "signed out">

export const signedOutPages = ["/login", "/signup", "/password"]

export const signedInPages = (ids: { readonly item: string; readonly folder: string }) =>
  Object.values(pages).flatMap((paths) => typeof paths === "string" ? [] : paths).map((path) => path.replace("{item}", ids.item).replace("{folder}", ids.folder))
