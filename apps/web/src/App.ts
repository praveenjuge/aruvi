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
const EmailLinkPage = Component.lazy("EmailLinkPage", () => import("./pages/EmailLinkPage.ts").then((m) => m.EmailLinkPage))
const SetupPage = Component.lazy("SetupPage", () => import("./pages/SetupPage.ts").then((m) => m.SetupPage))
const SetupUpdatesPage = Component.lazy("SetupUpdatesPage", () => import("./pages/SetupUpdatesPage.ts").then((m) => m.SetupUpdatesPage))
const PasswordPage = Component.lazy("PasswordPage", () => import("./pages/PasswordPage.ts").then((m) => m.PasswordPage))
const ConsentPage = Component.lazy("ConsentPage", () => import("./pages/ConsentPage.ts").then((m) => m.ConsentPage))
const DevicePage = Component.lazy("DevicePage", () => import("./pages/DevicePage.ts").then((m) => m.DevicePage))

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  RequestedSignOut: {},
  SignedOut: {},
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

const linkOf = (route: AppRoute) => route._tag === "Password" ? route.search.token ?? null : null

const isAuthRoute = (route: AppRoute) => route._tag === "SignIn" || route._tag === "SignUp"

/** Until the admin has an account, that's what a visitor is there for, unless they ask to sign in. */
const isRegistering = (route: AppRoute, { registration }: SessionInfo) =>
  route._tag === "SignUp" || (registration === "admin" && route._tag !== "SignIn")

/** A new Aruvi can't email its admin until the owner has said on Cloudflare who that is. */
const needsSetup = ({ registration, email }: SessionInfo) => registration === "admin" && email === "missing"

/** The page loaded on demand that the route shows, once the session says who's here. */
const lazyPageOf = (route: AppRoute, session: AsyncResult.AsyncResult<SessionInfo, unknown>) =>
  !AsyncResult.isSuccess(session)
    ? undefined
    : route._tag === "Password"
    ? route.search.token === undefined ? { name: "email", lazy: EmailLinkPage } : { name: "password", lazy: PasswordPage }
    : session.value.user === null && isRegistering(route, session.value)
    ? needsSetup(session.value) ? { name: "setup", lazy: SetupPage } : { name: "email", lazy: EmailLinkPage }
    : session.value.user === null
    ? { name: "auth", lazy: AuthPage }
    : route._tag === "Setup" && session.value.user.role === "admin"
    ? { name: "updates", lazy: SetupUpdatesPage }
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
    link: Schema.NullOr(Schema.String)
  }),
  message: AppMessage,
  queries: { session: { query: GetSession, args: ({ model }) => ({ link: model.link }) } }
}).make({
  // A link's token stays for the whole visit.
  init: ($) => ({
    route: $.props.route,
    loadedPages: [],
    link: linkOf($.props.route)
  }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route, link: linkOf(route) ?? $.model.link }),
    RequestedSignOut: ($) => $.run(SignOut.make()),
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
        model.route._tag === "Password"
          ? choosingPassword(h, model.route.search.token, value)
          : value.user === null ? signedOut(h, model.route, value) : signedIn(h, model.route, value.user)
    })
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSession.layer, SignOut.layer).pipe(Layer.provide(ApiClient.layer))
  )
)

type H = Html.H<typeof AppMessage.Type>

/** Shown signed in or not, since someone still signed in here may have forgotten their password too. */
const choosingPassword = (h: H, token: string | undefined, session: SessionInfo) =>
  token === undefined
    ? askingForLink(h, "forgot", session)
    : PasswordPage(h, {
      key: "password",
      props: { token, linkFor: session.linkFor, registration: session.registration },
      fallback: lazyFallback(h, true)
    })

const askingForLink = (h: H, mode: "register" | "forgot", { registration, email }: SessionInfo) =>
  EmailLinkPage(h, { key: mode, props: { mode, registration, email }, fallback: lazyFallback(h, true) })

const signedOut = (h: H, route: AppRoute, session: SessionInfo) =>
  isRegistering(route, session)
    ? needsSetup(session) ? SetupPage(h, { key: "setup", props: { addresses: session.addresses }, fallback: lazyFallback(h, true) }) : askingForLink(h, "register", session)
    : AuthPage(h, {
      key: "signIn",
      props: { registration: session.registration, email: session.email },
      onEmit: { Authenticated: () => AppMessage.Authenticated() },
      fallback: lazyFallback(h, true)
    })

const signedIn = (h: H, route: AppRoute, user: NonNullable<SessionInfo["user"]>) =>
  route._tag === "Setup" && user.role === "admin"
    ? SetupUpdatesPage(h, { props: {}, fallback: lazyFallback(h, true) })
    : route._tag === "Consent"
    ? ConsentPage(h, { props: { email: user.email }, fallback: lazyFallback(h, true) })
    : route._tag === "Device"
    ? DevicePage(h, { props: { userCode: route.search.user_code ?? null }, fallback: lazyFallback(h, true) })
    : Workspace(h, {
    key: user.id,
    props: { route, user },
    onEmit: { RequestedSignOut: () => AppMessage.RequestedSignOut() }
  })
