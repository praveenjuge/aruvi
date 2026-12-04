import type { SessionInfo } from "@aruvi/core/api/SessionApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { AuthPage } from "./pages/AuthPage.ts"
import { AppRoute } from "./routes.ts"
import { ApiClient } from "./services/ApiClient.ts"
import { AuthClient } from "./services/AuthClient.ts"
import { GetSession, SessionTag } from "./services/Session.ts"
import { strings } from "./strings.ts"

const AppNavigation = Router.navigable(AppRoute)

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedSignOut: {},
  SignedOut: {},
  Authenticated: {}
})

class SignOut extends Command.Service<SignOut>()("aruvi/SignOut", {
  success: AppMessage,
  invalidates: () => [SessionTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return () => auth.signOut.pipe(Effect.ignore, Effect.as(AppMessage.SignedOut()))
  }))
}

const isAuthRoute = (route: AppRoute) => route._tag === "SignIn" || route._tag === "SignUp"

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
  queries: {
    session: { query: GetSession, args: () => ({}) }
  }
}).make({
  init: ($) => ({ route: $.props.route }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    ClickedSignOut: ($) => $.run(SignOut.make()),
    SignedOut: ($) => $.run(AppNavigation.SignIn.replace().pipe(Command.asNoop)),
    Authenticated: ($) =>
      isAuthRoute($.model.route) ? $.run(AppNavigation.Library.replace().pipe(Command.asNoop)) : $.model
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
  ],
  head: () => [
    Head.titleTemplate((title) => `${title} · ${strings.appName}`),
    HtmlHead.lang("en")
  ],
  view: (h, model) =>
    AsyncResult.match(h.queries.session, {
      onInitial: () => h.div.class("splash").attr("aria-busy", "true").children(strings.loading),
      onFailure: () => h.div.class("splash").attr("role", "alert").children(strings.auth.genericError),
      onSuccess: ({ value }) => value.user === null ? signedOut(h, model.route, value) : signedIn(h, model.route, value)
    })
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSession.layer, SignOut.layer).pipe(
      Layer.provide(Layer.mergeAll(ApiClient.layer, AuthClient.layer))
    )
  )
)

type H = Html.H<typeof AppMessage.Type>

const signedOut = (h: H, route: AppRoute, session: SessionInfo) => {
  const mode = session.firstRun || route._tag === "SignUp" ? "signUp" : "signIn"
  return AuthPage(h, {
    key: mode,
    props: { mode, firstRun: session.firstRun, signupOpen: session.signupOpen },
    onEmit: { Authenticated: () => AppMessage.Authenticated() }
  })
}

const signedIn = (h: H, route: AppRoute, session: SessionInfo) =>
  h.div(
    h.a.class("skip-link").attr("href", "#main").children(strings.skipToContent),
    h.header.class("topbar").children(
      h.a.class("wordmark").attr("href", AppRoute.Library.href()).children(strings.appName),
      h.span(session.user?.name ?? ""),
      h.button.class("button", "quiet", "small").on("click", AppMessage.ClickedSignOut()).children(
        strings.auth.signOut
      )
    ),
    h.main.id("main").children(
      isAuthRoute(route) || route._tag === "Library"
        ? h.h1("Library")
        : h.section(
          h.h1(strings.notFound.title),
          h.p(strings.notFound.body),
          h.a.attr("href", AppRoute.Library.href()).children(strings.notFound.back)
        )
    )
  )
