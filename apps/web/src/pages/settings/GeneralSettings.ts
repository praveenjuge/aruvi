import { Effect, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { makeRadioGroup } from "effect/ui/kit"
import { Layer } from "effect"
import { icon } from "../../components/Icons.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { LANGUAGES, type Language, pickLanguage, pickedLanguage } from "../../i18n.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { UpdateSettings } from "../../services/Commands.ts"
import { GetSettings } from "../../services/Library.ts"
import { strings } from "../../strings.ts"

const t = strings.settings
const Theme = Schema.Literals(["system", "light", "dark"])
const ThemeRadioGroup = makeRadioGroup({ value: Theme })
const themes = [
  { value: "system", icon: "monitor" },
  { value: "light", icon: "sun" },
  { value: "dark", icon: "moon" }
] as const

/** Switches the app's language on this browser, which reloads the page. */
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

const GeneralMessage = UiSchema.TaggedEnum({
  PickedTheme: { theme: Theme },
  PickedLanguage: { code: Schema.String },
  ClickedSignOut: {}
})

const GeneralEvents = UiSchema.TaggedEnum({ RequestedSignOut: {} })

/** Who's signed in, how the app looks, and signing out. */
export const GeneralSettings = Html.component({
  name: "GeneralSettings",
  props: Schema.Struct({ email: Schema.String }),
  model: Schema.Null,
  message: GeneralMessage,
  events: GeneralEvents,
  queries: { settings: { query: GetSettings, args: () => ({}) } }
}).make({
  init: () => null,
  update: {
    PickedTheme: ($, { theme }) => $.run(UpdateSettings.make({ patch: { theme } })),
    PickedLanguage: ($, { code }) => code === (pickedLanguage() ?? AUTO) ? $.model : $.run(PickLanguage.make({ code })),
    ClickedSignOut: ($) => $.emit(GeneralEvents.RequestedSignOut())
  },
  view: (h) => {
    const theme = AsyncResult.isSuccess(h.queries.settings) ? h.queries.settings.value.theme : "system"
    const email = h.props.email
    return h.div.class("stack").children(
      h.section.class("card-section").attr("aria-labelledby", "account-title").children(
        h.h2.id("account-title").children(t.account),
        h.div.class("account-row").children(
          h.span.class("avatar").attr("aria-hidden", "true").children(email.slice(0, 1).toUpperCase()),
          h.div.class("setting-text").children(
            h.span.class("setting-title").children(email),
            h.span.class("setting-hint").children(t.signedIn)
          ),
          h.button.class("button", "small").attr("type", "button").on("click", GeneralMessage.ClickedSignOut())
            .children(icon(h, "logOut"), strings.auth.signOut)
        )
      ),
      h.section.class("card-section").attr("aria-labelledby", "theme-title").children(
        h.div.class("section-intro").children(
          h.h2.id("theme-title").children(t.appearance),
          h.p.class("setting-hint").children(t.appearanceHint)
        ),
        ThemeRadioGroup(h, {
          props: { value: theme, items: themes.map(({ value }) => ({ value })) },
          onEmit: { Picked: ({ value }) => GeneralMessage.PickedTheme({ theme: value }) },
          view: (group) =>
            group.root(h.div.class("theme-options").attr("aria-labelledby", "theme-title")).children(
              themes.map(({ value, icon: name }) =>
                group.radio({ element: h.button.class("theme-option"), value }).children(
                  h.span.class("theme-preview", `theme-preview-${value}`).attr("aria-hidden", "true").children(
                    h.span.class("tp-side"),
                    h.span.class("tp-body").children(h.span.class("tp-line"), h.span.class("tp-line", "short")),
                    h.span.class("theme-check").children(icon(h, "check"))
                  ),
                  h.span.class("theme-label").children(icon(h, name), t.themes[value])
                )
              )
            )
        })
      ),
      h.section.class("card-section").attr("aria-labelledby", "language-title").children(
        h.div.class("setting-rows").children(
          h.div.class("setting-row").children(
            h.div.class("setting-text").children(
              h.h2.class("setting-title").id("language-title").children(t.language),
              h.span.class("setting-hint").children(t.languageHint)
            ),
            SelectMenu(h, {
              key: "language",
              props: { label: t.language, hideLabel: true, value: pickedLanguage() ?? AUTO, items: languageItems() },
              onEmit: { Picked: ({ value }) => GeneralMessage.PickedLanguage({ code: value }) }
            })
          )
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSettings.layer, UpdateSettings.layer, PickLanguage.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
