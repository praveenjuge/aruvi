import { Api } from "@aruvi/api/Api"
import { AppConfig } from "@aruvi/core/AppConfig"
import { HttpServicesLive, PlatformLive } from "@aruvi/core/Platform"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse, HttpRouter } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Routes, Services } from "../src/App.ts"

export const origin = "http://localhost:4100"

export const testPassword = "test-password-123"

/** A signed-in (or anonymous) browser talking to an in-process Aruvi. */
export interface Client {
  readonly fetch: (path: string, init?: RequestInit) => Effect.Effect<HttpClientResponse.HttpClientResponse>
  readonly json: <T = any>(
    path: string,
    init?: Omit<RequestInit, "body"> & { body?: unknown }
  ) => Effect.Effect<{ status: number; body: T }>
  readonly signUp: (email: string, password?: string, name?: string) => Effect.Effect<HttpClientResponse.HttpClientResponse>
  readonly signIn: (email: string, password?: string) => Effect.Effect<HttpClientResponse.HttpClientResponse>
  /** The typed REST client the web app uses, sending this browser's cookies. */
  readonly api: HttpApiClient.ForApi<typeof Api>
  /** A `fetch` for full URLs on the app, such as one to give `FetchHttpClient`. */
  readonly webFetch: typeof globalThis.fetch
}

type Handler = (request: Request) => Promise<Response>

const makeClient = Effect.fnUntraced(function*(handler: Handler, number: number) {
  const cookies = new Map<string, string>()
  // Each client looks like its own browser to the rate limiter.
  const ip = `10.0.${Math.floor(number / 250)}.${number % 250}`
  const send = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (cookies.size > 0) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "))
    if (!headers.has("origin")) headers.set("origin", origin)
    headers.set("x-forwarded-for", ip)
    const response = await handler(new Request(origin + path, { ...init, headers }))
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";")
      const [name, ...value] = pair!.split("=")
      cookies.set(name!.trim(), value.join("="))
    }
    return response
  }
  const fetch = (path: string, init?: RequestInit) =>
    Effect.promise(() => send(path, init)).pipe(
      Effect.map((response) => HttpClientResponse.fromWeb(HttpClientRequest.get(origin + path), response))
    )
  const json = <T = any>(path: string, init: Omit<RequestInit, "body"> & { body?: unknown } = {}) => {
    const { body, ...rest } = init
    return fetch(path, {
      ...rest,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { "content-type": "application/json", ...(rest.headers as Record<string, string> | undefined) }
    }).pipe(
      Effect.flatMap((response) =>
        Effect.map(Effect.orDie(response.text), (text) => ({ status: response.status, body: (text === "" ? undefined : JSON.parse(text)) as T }))
      )
    )
  }
  const webFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    return send(url.pathname + url.search, init)
  }) as typeof globalThis.fetch
  const api = yield* HttpApiClient.make(Api, {
    transformClient: (client) =>
      client.pipe(
        HttpClient.mapRequest(HttpClientRequest.prependUrl(origin)),
        HttpClient.transformResponse(Effect.provideService(FetchHttpClient.Fetch, webFetch))
      )
  }).pipe(Effect.provide(FetchHttpClient.layer))
  const postJson = (path: string, body: unknown) =>
    fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  return {
    api,
    webFetch,
    fetch,
    json,
    signUp: (email, password = testPassword, name = email.split("@")[0]!) =>
      postJson("/api/auth/sign-up/email", { email, password, name }),
    signIn: (email, password = testPassword) => postJson("/api/auth/sign-in/email", { email, password })
  } satisfies Client
})

/** An in-process Aruvi with its own data directory, which goes away with the test. */
export class TestApp extends Context.Service<TestApp, {
  /** A new browser with no cookies. */
  readonly client: Effect.Effect<Client>
  readonly dataDir: string
}>()("test/TestApp") {
  static readonly layer = (overrides: Partial<AppConfig["Service"]> = {}) =>
    Layer.effect(
      TestApp,
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dataDir = yield* fs.makeTempDirectoryScoped({ prefix: "aruvi-test-" })
        const config = AppConfig.layerTest(dataDir, {
          databasePath: path.join(dataDir, "aruvi.db"),
          publicUrl: origin,
          ...overrides
        })
        const app = Routes.pipe(Layer.provideMerge(Services), Layer.provide(config), Layer.provide(HttpServicesLive))
        const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true })
        yield* Effect.addFinalizer(() => Effect.promise(dispose))
        let clients = 0
        return TestApp.of({ dataDir, client: Effect.suspend(() => makeClient(handler, ++clients)) })
      })
    ).pipe(Layer.provideMerge(PlatformLive))
}

/** A new browser on the test app. */
export const client = Effect.flatMap(TestApp, (app) => app.client)

/** A new browser, signed up as `email`. */
export const signedUp = (email: string) =>
  Effect.gen(function*() {
    const browser = yield* client
    yield* browser.signUp(email)
    return browser
  })
