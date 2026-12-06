import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { makeRadioGroup } from "effect/ui/kit"
import { Layer } from "effect"
import { icon } from "../../components/Icons.ts"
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

const GeneralMessage = UiSchema.TaggedEnum({
  PickedTheme: { theme: Theme },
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
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSettings.layer, UpdateSettings.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
