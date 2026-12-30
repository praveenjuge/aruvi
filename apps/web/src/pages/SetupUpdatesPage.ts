import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../components/Icons.ts"
import { loading } from "../components/Loading.ts"
import { setupSteps } from "../components/SetupSteps.ts"
import { AppRoute } from "../routes.ts"
import { GetAdminSettings } from "../services/AdminSettings.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"

const t = strings.setup
const docs = "https://aruvi.praveenjuge.com"

const UpdatesMessage = UiSchema.TaggedEnum({ ClickedTurnOn: {} })

/**
 * The last step of a new Aruvi's setup, once its admin is in: automatic updates.
 * It waits for the sign-in, because the page on GitHub names their copy, which nobody else should see.
 */
export const SetupUpdatesPage = Html.component({
  name: "SetupUpdatesPage",
  props: Schema.Struct({}),
  model: Schema.Struct({ opened: Schema.Boolean }),
  message: UpdatesMessage,
  queries: { settings: { query: GetAdminSettings, args: () => ({}) } }
}).make({
  init: () => ({ opened: false }),
  update: { ClickedTurnOn: ($) => $.evolve({ opened: true }) },
  head: () => [Head.title(t.title)],
  view: (h, model) => {
    const outside = (href: string) => ({ href, target: "_blank", rel: "noopener noreferrer" })
    const library = (text: string, primary: boolean) =>
      h.a.class("button", ...(primary ? ["primary"] : [])).attr("href", AppRoute.Library.href({ search: {} })).children(text)
    const body = AsyncResult.match(h.queries.settings, {
      onInitial: () => [loading(h)],
      onFailure: () => [h.p.class("notice", "error").children(strings.errors.generic), h.div.class("setup-actions").children(library(t.finish, true))],
      onSuccess: ({ value: { automaticUpdates: automatic } }) =>
        automatic === null
          ? [
            h.p(t.updatesByHand, " ", h.a.attrs(outside(`${docs}/install#without-the-button`)).children(t.updatesByHandHelp)),
            h.div.class("setup-actions").children(library(t.finish, true))
          ]
          : automatic.on
          ? [h.p(strings.admin.automaticOn), h.div.class("setup-actions").children(library(t.finish, true))]
          : [
            h.p(t.updates),
            h.p(t.updatesHow),
            h.div.class("setup-actions").children(
              h.a.class("button", ...(model.opened ? [] : ["primary"])).attrs(outside(automatic.url)).on("click", UpdatesMessage.ClickedTurnOn())
                .children(icon(h, "externalLink"), t.updatesOpen),
              library(model.opened ? t.finish : t.skip, model.opened)
            ),
            h.p.class("muted").children(t.updatesLater)
          ]
    })
    const next = h.nav.class("setup-next").attr("aria-labelledby", "setup-next").children(
      h.h2.id("setup-next").children(t.nextTitle),
      h.ul(
        h.li(h.a.attrs(outside(`${docs}/domain`)).children(t.nextDomain)),
        h.li(h.a.attrs(outside(`${docs}/extension`)).children(t.nextExtension)),
        h.li(h.a.attrs(outside(`${docs}/agents`)).children(t.nextAgents)),
        h.li(h.a.attr("href", AppRoute.SettingsPage.href({ params: { section: "people" } })).children(t.nextPeople))
      )
    )
    return setupSteps(h, { current: 4, after: next }, ...body)
  }
}).pipe(Component.provide(GetAdminSettings.layer.pipe(Layer.provide(ApiClient.layer))))
