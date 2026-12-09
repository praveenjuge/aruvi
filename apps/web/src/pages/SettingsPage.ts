import { Schema } from "effect"
import { Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { NavigationLinks } from "effect/ui/kit"
import { appBar } from "../components/AppBar.ts"
import { icon, type IconName } from "../components/Icons.ts"
import { AppRoute, SettingsSection } from "../routes.ts"
import { strings } from "../strings.ts"
import { ActivitySettings } from "./settings/ActivitySettings.ts"
import { AdminSettings } from "./settings/AdminSettings.ts"
import { ConnectionSettings } from "./settings/ConnectionSettings.ts"
import { DataSettings } from "./settings/DataSettings.ts"
import { GeneralSettings } from "./settings/GeneralSettings.ts"
import { KeyboardSettings } from "./settings/KeyboardSettings.ts"
import { FolderSuggestions } from "./settings/FolderSuggestions.ts"
import { RulesSettings } from "./settings/RulesSettings.ts"
import { FeedsSettings } from "./settings/FeedsSettings.ts"
import { TagsSettings } from "./settings/TagsSettings.ts"

const t = strings.settings

const SettingsMessage = UiSchema.TaggedEnum({ RequestedSignOut: {} })
const SettingsEvents = UiSchema.TaggedEnum({ RequestedSignOut: {} })

type Page = { readonly section: SettingsSection | null; readonly label: string; readonly icon: IconName }

const pages = (isAdmin: boolean): ReadonlyArray<Page> => [
  { section: null, label: t.sections.general, icon: "user" },
  { section: "connections", label: t.sections.connections, icon: "plug" },
  { section: "data", label: t.sections.data, icon: "drive" },
  { section: "activity", label: t.sections.activity, icon: "activity" },
  { section: "tags", label: t.sections.tags, icon: "hash" },
  { section: "rules", label: t.sections.rules, icon: "zap" },
  { section: "feeds", label: t.sections.feeds, icon: "rss" },
  { section: "keyboard", label: t.sections.keyboard, icon: "keyboard" },
  ...(isAdmin ? [{ section: "admin" as const, label: t.sections.admin, icon: "shield" as const }] : [])
]

const hrefOf = (section: SettingsSection | null) =>
  section === null ? AppRoute.Settings.href() : AppRoute.SettingsPage.href({ params: { section } })

/** Settings, a page per topic with a list of them beside it. Admin shows only to admins. */
export const SettingsPage = Html.component({
  name: "SettingsPage",
  props: Schema.Struct({ email: Schema.String, isAdmin: Schema.Boolean, section: Schema.NullOr(SettingsSection) }),
  model: Schema.Null,
  message: SettingsMessage,
  events: SettingsEvents
}).make({
  init: () => null,
  update: { RequestedSignOut: ($) => $.emit(SettingsEvents.RequestedSignOut()) },
  head: ($) => [Head.title(pages(true).find((page) => page.section === $.props.section)?.label ?? t.title)],
  view: (h) => {
    const { section, isAdmin } = h.props
    const shown = pages(isAdmin)
    const current = shown.find((page) => page.section === section)
    return h.div.class("screen").children(appBar(h, {
      title: current?.label ?? strings.notFound.title,
      titleId: "settings-title",
      crumbs: [{ href: AppRoute.Settings.href(), label: t.title }]
    }), h.div.class("settings-layout").children(
      NavigationLinks(h, {
        props: { orientation: "vertical" },
        view: (nav) =>
          nav.root(h.nav.class("settings-nav").attr("aria-label", t.title)).children(
            nav.list(h.ul.class("nav-list")).children(
              shown.map((page) =>
                nav.item(h.li.key(page.section ?? "general")).children(
                  nav.link({ element: h.a.class("nav-link").attr("href", hrefOf(page.section)), active: page.section === section })
                    .children(icon(h, page.icon), h.span.class("nav-label").children(page.label))
                )
              )
            )
          )
      }),
      h.section.class("page").attr("aria-labelledby", "settings-title").children(
        current === undefined ? null : sectionView(h, current.section, h.props.email)
      )
    ))
  }
})

const sectionView = (h: Html.H<typeof SettingsMessage.Type>, section: SettingsSection | null, email: string) => {
  switch (section) {
    case null:
      return GeneralSettings(h, { props: { email }, onEmit: { RequestedSignOut: () => SettingsMessage.RequestedSignOut() } })
    case "connections":
      return ConnectionSettings(h, {})
    case "data":
      return DataSettings(h, {})
    case "activity":
      return ActivitySettings(h, {})
    case "tags":
      return TagsSettings(h, {})
    case "rules":
      return h.div.class("stack").children(RulesSettings(h, {}), FolderSuggestions(h, {}))
    case "feeds":
      return FeedsSettings(h, {})
    case "keyboard":
      return KeyboardSettings(h)
    case "admin":
      return AdminSettings(h, {})
  }
}
