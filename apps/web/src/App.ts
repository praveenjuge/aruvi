import { Schema } from "effect"
import { Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppRoute } from "./routes.ts"

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedCount: {}
})

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute, count: Schema.Number }),
  message: AppMessage
}).make({
  init: ($) => ({ route: $.props.route, count: 0 }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    ClickedCount: ($) => $.evolve({ count: (n) => n + 1 })
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
  ],
  view: (h, model) =>
    h.div(
      h.nav(
        h.a.attr("href", AppRoute.Home.href()).children("Home"),
        " ",
        h.a.attr("href", AppRoute.About.href()).children("About")
      ),
      AppRoute.match(model.route, {
        Home: () => h.h1("Home"),
        About: () => h.h1("About"),
        NotFound: () => h.h1("Not found")
      }),
      h.button.on("click", AppMessage.ClickedCount()).children(`Count ${model.count}`)
    )
})
