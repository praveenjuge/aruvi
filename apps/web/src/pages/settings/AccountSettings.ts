import { Effect, Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { makeRadioGroup } from "effect/ui/kit"
import { icon } from "../../components/Icons.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { LANGUAGES, type Language, pickLanguage, pickedLanguage } from "../../i18n.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { UpdateSettings } from "../../services/Commands.ts"
import { GetSettings } from "../../services/Library.ts"
import { strings } from "../../strings.ts"
import { DeleteAccountRow } from "./DeleteAccountRow.ts"
import { DevicesSection } from "./DevicesSection.ts"
import { settingRow, settingsPage, settingsSection } from "./Parts.ts"
import { PasswordRow } from "./PasswordRow.ts"

const t = strings.settings
const Theme = Schema.Literals(["system", "light", "dark"])
const ThemeRadioGroup = makeRadioGroup({ value: Theme })
const themes = [
  { value: "system", icon: "monitor" },
  { value: "light", icon: "sun" },
  { value: "dark", icon: "moon" }
] as const

class PickLanguage extends Command.Service<PickLanguage>()("aruvi/PickLanguage", {
  args: { code: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ code }) =>
    Effect.sync(() => pickLanguage(LANGUAGES.some((language) => language.code === code) ? code as Language : null))
  ))
}

const AUTO = "auto"
const languageItems = () => [
  { value: AUTO, label: t.languageAuto },
  ...LANGUAGES.map((language) => ({ value: language.code, label: language.name }))
]

const AccountMessage = UiSchema.TaggedEnum({
  PickedTheme: { theme: Theme },
  PickedLanguage: { code: Schema.String },
  ClickedSignOut: {}
})

const AccountEvents = UiSchema.TaggedEnum({ RequestedSignOut: {} })

export const AccountSettings = Html.component({
  name: "AccountSettings",
  props: Schema.Struct({ email: Schema.String, isAdmin: Schema.Boolean }),
  model: Schema.Null,
  message: AccountMessage,
  events: AccountEvents,
  queries: { settings: { query: GetSettings, args: () => ({}) } }
}).make({
  init: () => null,
  update: {
    PickedTheme: ($, { theme }) => $.run(UpdateSettings.make({ patch: { theme } })),
    PickedLanguage: ($, { code }) => code === (pickedLanguage() ?? AUTO) ? $.model : $.run(PickLanguage.make({ code })),
    ClickedSignOut: ($) => $.emit(AccountEvents.RequestedSignOut())
  },
  view: (h) => {
    const theme = AsyncResult.isSuccess(h.queries.settings) ? h.queries.settings.value.theme : "system"
    const { email, isAdmin } = h.props
    return settingsPage(
      h,
      "account",
      null,
      settingsSection(
        h,
        { id: "signed-in", label: strings.auth.email },
        h.div.class("settings-card").children(
          h.div.class("setting-row").children(
            h.span.class("avatar").attr("aria-hidden", "true").children(email.slice(0, 1).toUpperCase()),
            h.div.class("setting-text").children(
              h.span.class("setting-title").children(email),
              h.span.class("setting-hint").children(isAdmin ? strings.admin.adminRole : strings.admin.memberRole)
            ),
            h.button.class("button").attr("type", "button").on("click", AccountMessage.ClickedSignOut())
              .children(icon(h, "logOut"), strings.auth.signOut)
          ),
          PasswordRow(h, {})
        )
      ),
      settingsSection(
        h,
        { id: "appearance-title", title: t.appearance },
        h.div.class("settings-card").children(
          settingRow(
            h,
            { title: t.theme, hint: t.themeHint, wide: true },
            ThemeRadioGroup(h, {
              props: { value: theme, items: themes.map(({ value }) => ({ value })) },
              onEmit: { Picked: ({ value }) => AccountMessage.PickedTheme({ theme: value }) },
              view: (group) =>
                group.root(h.div.class("segmented").attr("aria-label", t.theme)).children(
                  themes.map(({ value, icon: name }) =>
                    group.radio({ element: h.button.class("tab"), value }).children(icon(h, name), t.themes[value])
                  )
                )
            })
          ),
          settingRow(
            h,
            { title: t.language, hint: t.languageHint, wide: true },
            SelectMenu(h, {
              key: "language",
              props: { label: t.language, hideLabel: true, value: pickedLanguage() ?? AUTO, items: languageItems() },
              onEmit: { Picked: ({ value }) => AccountMessage.PickedLanguage({ code: value }) }
            })
          )
        )
      ),
      DevicesSection(h, {}),
      settingsSection(h, { id: "delete", label: t.deleteAccount }, h.div.class("settings-card").children(DeleteAccountRow(h, {})))
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSettings.layer, UpdateSettings.layer, PickLanguage.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
