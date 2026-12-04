import type { SessionInfo } from "@aruvi/core/api/SessionApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { AuthPage } from "./pages/AuthPage.ts"
import { ConsentPage } from "./pages/ConsentPage.ts"
import { DevicePage } from "./pages/DevicePage.ts"
import { AppRoute } from "./routes.ts"
import { ApiClient, Keys } from "./services/ApiClient.ts"
import { AuthClient } from "./services/AuthClient.ts"
import { applyTheme } from "./services/Commands.ts"
import { GetSession } from "./services/Session.ts"
import { Workspace } from "./shell/Workspace.ts"
import { strings } from "./strings.ts"

const AppNavigation = Router.navigable(AppRoute)

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  RequestedSignOut: {},
  SignedOut: {},
  Authenticated: {}
})

class SignOut extends Command.Service<SignOut>()("aruvi/SignOut", { success: AppMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return () =>
      auth.signOut.pipe(
        Effect.ignore,
        Effect.andThen(Effect.sync(() => applyTheme("system"))),
        Effect.andThen(reactivity.invalidate([Keys.session])),
        Effect.as(AppMessage.SignedOut())
      )
  }))
}

const isAuthRoute = (route: AppRoute) => route._tag === "SignIn" || route._tag === "SignUp"

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
  queries: { session: { query: GetSession, args: () => ({}) } }
}).make({
  init: ($) => ({ route: $.props.route }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    RequestedSignOut: ($) => $.run(SignOut.make()),
    SignedOut: ($) => $.run(AppNavigation.SignIn.replace().pipe(Command.asNoop)),
    Authenticated: ($) =>
      isAuthRoute($.model.route) ? $.run(AppNavigation.Library.replace({ search: {} }).pipe(Command.asNoop)) : $.model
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
      onFailure: () => h.div.class("splash").attr("role", "alert").children(strings.errors.generic),
      onSuccess: ({ value }) => value.user === null ? signedOut(h, model.route, value) : signedIn(h, model.route, value.user)
    })
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSession.layer, SignOut.layer).pipe(Layer.provide(Layer.mergeAll(ApiClient.layer, AuthClient.layer)))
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

const signedIn = (h: H, route: AppRoute, user: NonNullable<SessionInfo["user"]>) =>
  route._tag === "Consent"
    ? ConsentPage(h, { props: { userName: user.name } })
    : route._tag === "Device"
    ? DevicePage(h, { props: { userCode: route.search.user_code ?? null } })
    : Workspace(h, {
    key: user.id,
    props: { route, user },
    onEmit: { RequestedSignOut: () => AppMessage.RequestedSignOut() }
  })
