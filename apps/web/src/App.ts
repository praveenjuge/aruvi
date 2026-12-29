import type { SessionInfo } from "@aruvi/api/SessionApi"
import { Effect, Layer, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { AppRoute } from "./routes.ts"
import { ApiClient, Keys } from "./services/ApiClient.ts"
import { applyTheme } from "./services/Commands.ts"
import { currentLanguage } from "./i18n.ts"
import { GetSession } from "./services/Session.ts"
import { awaitPage, lazyFallback } from "./shell/LazyPages.ts"
import { Workspace } from "./shell/Workspace.ts"
import { strings } from "./strings.ts"

const AppNavigation = Router.navigable(AppRoute)

// Pages most visits never show load from chunks of their own.
const AuthPage = Component.lazy("AuthPage", () => import("./pages/AuthPage.ts").then((m) => m.AuthPage))
const ResetPage = Component.lazy("ResetPage", () => import("./pages/ResetPage.ts").then((m) => m.ResetPage))
const ConsentPage = Component.lazy("ConsentPage", () => import("./pages/ConsentPage.ts").then((m) => m.ConsentPage))
const DevicePage = Component.lazy("DevicePage", () => import("./pages/DevicePage.ts").then((m) => m.DevicePage))

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  RequestedSignOut: {},
  SignedOut: {},
  GotResetToken: { token: Schema.String },
  Authenticated: {},
  LoadedPage: { name: Schema.String }
})

class SignOut extends Command.Service<SignOut>()("aruvi/SignOut", { success: AppMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    const reactivity = yield* Reactivity.Reactivity
    return () =>
      client.execute(HttpClientRequest.post(`${globalThis.location.origin}/api/auth/sign-out`)).pipe(
        Effect.ignore,
        // Read later kept for offline goes with the sign-in.
        Effect.andThen(Effect.sync(() => navigator.serviceWorker?.controller?.postMessage({ type: "signed-out" }))),
        Effect.andThen(Effect.sync(() => applyTheme("system"))),
        Effect.andThen(reactivity.invalidate([Keys.session])),
        Effect.as(AppMessage.SignedOut())
      )
  }))
}

const resetOf = (route: AppRoute) => route._tag === "Reset" ? route.search.token ?? null : null

const isAuthRoute = (route: AppRoute) => route._tag === "SignIn" || route._tag === "SignUp"

/** The page loaded on demand that the route shows, once the session says who's here. */
const lazyPageOf = (route: AppRoute, session: AsyncResult.AsyncResult<SessionInfo, unknown>) =>
  !AsyncResult.isSuccess(session)
    ? undefined
    : route._tag === "Reset"
    ? { name: "reset", lazy: ResetPage }
    : session.value.user === null
    ? { name: "auth", lazy: AuthPage }
    : route._tag === "Consent"
    ? { name: "consent", lazy: ConsentPage }
    : route._tag === "Device"
    ? { name: "device", lazy: DevicePage }
    : undefined

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({
    route: AppRoute,
    loadedPages: Schema.Array(Schema.String),
    invite: Schema.NullOr(Schema.String),
    reset: Schema.NullOr(Schema.String)
  }),
  message: AppMessage,
  queries: { session: { query: GetSession, args: ({ model }) => ({ invite: model.invite, reset: model.reset }) } }
}).make({
  // An invite link opens the sign-up page, and a reset link its own; the token stays for the whole visit.
  init: ($) => ({
    route: $.props.route,
    loadedPages: [],
    invite: $.props.route._tag === "SignUp" ? $.props.route.search.invite ?? null : null,
    reset: resetOf($.props.route)
  }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route, reset: resetOf(route) ?? $.model.reset }),
    RequestedSignOut: ($) => $.run(SignOut.make()),
    GotResetToken: ($, { token }) => $.run(AppNavigation.Reset.replace({ search: { token } }).pipe(Command.asNoop)),
    SignedOut: ($) => $.run(AppNavigation.SignIn.replace().pipe(Command.asNoop)),
    Authenticated: ($) =>
      isAuthRoute($.model.route) ? $.run(AppNavigation.Library.replace({ search: {} }).pipe(Command.asNoop)) : $.model,
    LoadedPage: ($, { name }) => $.evolve({ loadedPages: (pages) => [...pages, name] })
  },
  subscriptions: ({ model, queries }) => [
    ...awaitPage(lazyPageOf(model.route, queries.session), model.loadedPages, (name) => AppMessage.LoadedPage({ name })),
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
  ],
  head: () => [
    Head.titleTemplate((title) => `${title} · ${strings.appName}`),
    HtmlHead.lang(currentLanguage())
  ],
  view: (h, model) =>
    AsyncResult.match(h.queries.session, {
      onInitial: () => h.div.class("splash").attr("aria-busy", "true").children(strings.loading),
      onFailure: () => h.div.class("splash").attr("role", "alert").children(strings.errors.generic),
      onSuccess: ({ value }) =>
        model.route._tag === "Reset"
          ? resetting(h, model.route.search.token ?? null, value)
          : value.user === null ? signedOut(h, model.route, value) : signedIn(h, model.route, value.user)
    })
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSession.layer, SignOut.layer).pipe(Layer.provide(ApiClient.layer))
  )
)

type H = Html.H<typeof AppMessage.Type>

/** Shown signed in or not, since someone still signed in here may have forgotten their password too. */
const resetting = (h: H, token: string | null, session: SessionInfo) =>
  ResetPage(h, {
    key: "reset",
    props: { token, email: session.resetFor, hasSetupPassword: session.setup === "password" && !session.firstRun },
    onEmit: { GotToken: ({ token }) => AppMessage.GotResetToken({ token }) },
    fallback: lazyFallback(h, true)
  })

const signedOut = (h: H, route: AppRoute, session: SessionInfo) => {
  const mode = session.firstRun || route._tag === "SignUp" ? "signUp" : "signIn"
  return AuthPage(h, {
    key: mode,
    props: {
      mode,
      firstRun: session.firstRun,
      setup: session.setup,
      signupOpen: session.signupOpen,
      invite: route._tag === "SignUp" ? route.search.invite ?? null : null
    },
    onEmit: { Authenticated: () => AppMessage.Authenticated() },
    fallback: lazyFallback(h, true)
  })
}

const signedIn = (h: H, route: AppRoute, user: NonNullable<SessionInfo["user"]>) =>
  route._tag === "Consent"
    ? ConsentPage(h, { props: { email: user.email }, fallback: lazyFallback(h, true) })
    : route._tag === "Device"
    ? DevicePage(h, { props: { userCode: route.search.user_code ?? null }, fallback: lazyFallback(h, true) })
    : Workspace(h, {
    key: user.id,
    props: { route, user },
    onEmit: { RequestedSignOut: () => AppMessage.RequestedSignOut() }
  })
