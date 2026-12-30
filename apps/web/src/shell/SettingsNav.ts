import type { Html } from "effect/ui/html"
import { NavigationLinks } from "effect/ui/kit"
import { icon, type IconName } from "../components/Icons.ts"
import { AppRoute, type SettingsSection } from "../routes.ts"
import { strings } from "../strings.ts"

const t = strings.settings

type Page = { readonly section: SettingsSection; readonly icon: IconName }

const everyone: ReadonlyArray<Page> = [
  { section: "account", icon: "user" },
  { section: "connections", icon: "plug" },
  { section: "automation", icon: "zap" },
  { section: "tags", icon: "tags" },
  { section: "data", icon: "drive" },
  { section: "activity", icon: "activity" }
]

const adminOnly: ReadonlyArray<Page> = [
  { section: "people", icon: "users" },
  { section: "system", icon: "server" }
]

export const settingsGroups = (isAdmin: boolean) => [
  { title: t.title, pages: everyone },
  ...(isAdmin ? [{ title: t.admin, pages: adminOnly }] : [])
]

export const settingsHref = (section: SettingsSection) => AppRoute.SettingsPage.href({ params: { section } })

/** Takes the place of the library's sidebar while settings are open. */
export const settingsNav = <M>(h: Html.H<M>, options: {
  readonly current: SettingsSection
  readonly isAdmin: boolean
  readonly onShortcuts: M
}) =>
  NavigationLinks(h, {
    key: "settings-nav",
    props: { orientation: "vertical" },
    view: (nav) =>
      nav.root(h.nav.class("sidebar-nav").attr("aria-label", t.title)).children(
        settingsGroups(options.isAdmin).map(({ title, pages }) =>
          h.div.key(title).class("nav-section").attrs({ role: "group", "aria-label": title }).children(
            h.div.class("nav-heading").children(h.h2(title)),
            nav.list(h.ul.class("nav-list")).children(
              pages.map(({ section, icon: name }) =>
                nav.item(h.li.key(section)).children(
                  nav.link({ element: h.a.class("nav-link").attr("href", settingsHref(section)), active: section === options.current })
                    .children(icon(h, name), h.span.class("nav-label").children(t.sections[section]))
                )
              )
            )
          )
        ),
        h.button.class("nav-link").attrs({ type: "button", "aria-keyshortcuts": "?" }).on("click", options.onShortcuts).children(
          icon(h, "keyboard"),
          h.span.class("nav-label").children(t.shortcuts),
          h.kbd.class("keycap").attr("aria-hidden", "true").children("?")
        )
      )
  })
