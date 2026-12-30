import { Schema } from "effect"
import { Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../components/Icons.ts"
import { AppRoute, SettingsSection } from "../routes.ts"
import { settingsGroups, settingsHref } from "../shell/SettingsNav.ts"
import { strings } from "../strings.ts"
import { AccountSettings } from "./settings/AccountSettings.ts"
import { ActivitySettings } from "./settings/ActivitySettings.ts"
import { AiStyleSection } from "./settings/AiStyleSection.ts"
import { ConnectionSettings } from "./settings/ConnectionSettings.ts"
import { DataSettings } from "./settings/DataSettings.ts"
import { FeedsSection } from "./settings/FeedsSection.ts"
import { settingsPage } from "./settings/Parts.ts"
import { PeopleSettings } from "./settings/PeopleSettings.ts"
import { RulesSection } from "./settings/RulesSection.ts"
import { SystemSettings } from "./settings/SystemSettings.ts"
import { TagsSettings } from "./settings/TagsSettings.ts"

const t = strings.settings

const SettingsMessage = UiSchema.TaggedEnum({ RequestedSignOut: {} })
const SettingsEvents = UiSchema.TaggedEnum({ RequestedSignOut: {} })
type H = Html.H<typeof SettingsMessage.Type>

/** Without a `section`, a phone shows the list of pages and anything wider shows the first one. */
export const SettingsPage = Html.component({
  name: "SettingsPage",
  props: Schema.Struct({ email: Schema.String, isAdmin: Schema.Boolean, section: Schema.NullOr(SettingsSection) }),
  model: Schema.Null,
  message: SettingsMessage,
  events: SettingsEvents
}).make({
  init: () => null,
  update: { RequestedSignOut: ($) => $.emit(SettingsEvents.RequestedSignOut()) },
  head: ($) => [Head.title($.props.section === null ? t.title : t.sections[$.props.section])],
  view: (h) => {
    const { section, isAdmin, email } = h.props
    if (!isAdmin && (section === "people" || section === "system")) return notFound(h)
    return h.div.class("settings", section === null && "settings-start").children(
      section === null && index(h, isAdmin),
      sectionView(h, section ?? "account", email, isAdmin)
    )
  }
})

const notFound = (h: H) =>
  h.div.class("settings").children(h.section.class("settings-page").children(
    h.h1(strings.notFound.title),
    h.p(h.a.attr("href", AppRoute.Settings.href()).children(t.title))
  ))

const index = (h: H, isAdmin: boolean) =>
  h.nav.class("settings-page", "settings-index").attr("aria-label", t.title).children(
    h.h1(t.title),
    settingsGroups(isAdmin).map(({ title, pages }, at) =>
      h.section.key(title).class("activity-day").attr("aria-label", title).children(
        at > 0 && h.h2(title),
        h.ul.class("settings-card").children(pages.map(({ section, icon: name }) =>
          h.li.key(section).children(
            h.a.class("index-link").attr("href", settingsHref(section)).children(icon(h, name), h.span(t.sections[section]), icon(h, "chevronRight"))
          )
        ))
      )
    )
  )

const sectionView = (h: H, section: SettingsSection, email: string, isAdmin: boolean) => {
  switch (section) {
    case "account":
      return AccountSettings(h, { props: { email, isAdmin }, onEmit: { RequestedSignOut: () => SettingsMessage.RequestedSignOut() } })
    case "connections":
      return ConnectionSettings(h, {})
    case "automation":
      return settingsPage(h, "automation", null, FeedsSection(h, {}), RulesSection(h, {}), AiStyleSection(h, {}))
    case "tags":
      return TagsSettings(h, {})
    case "data":
      return DataSettings(h, {})
    case "activity":
      return ActivitySettings(h, {})
    case "people":
      return PeopleSettings(h, {})
    case "system":
      return SystemSettings(h, {})
  }
}
