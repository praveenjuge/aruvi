import { AppConfig } from "@aruvi/core/AppConfig"
import { HttpServicesLive, PlatformLive } from "@aruvi/core/Platform"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { HttpClientRequest, HttpClientResponse, HttpRouter } from "effect/http"
import { Routes, Services } from "../src/server/BunApp.ts"

export const origin = "http://localhost:4100"

const testPassword = "test-password-123"

/** A signed-in (or anonymous) browser talking to an in-process Aruvi, for the CLI's unit test. */
export interface Client {
  readonly fetch: (path: string, init?: RequestInit) => Effect.Effect<HttpClientResponse.HttpClientResponse>
  readonly json: <T = any>(
    path: string,
    init?: Omit<RequestInit, "body"> & { body?: unknown }
  ) => Effect.Effect<{ status: number; body: T }>
  readonly signUp: (email: string, invite?: string) => Effect.Effect<HttpClientResponse.HttpClientResponse>
  /** A `fetch` for full URLs on the app, such as one to give `FetchHttpClient`. */
  readonly webFetch: typeof globalThis.fetch
}

type Handler = (request: Request) => Promise<Response>

const makeClient = (handler: Handler, number: number) => Effect.sync((): Client => {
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
  return {
    webFetch,
    fetch,
    json,
    signUp: (email, invite) =>
      fetch("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", ...(invite === undefined ? {} : { "x-aruvi-invite": invite }) },
        body: JSON.stringify({ email, password: testPassword })
      })
  }
})

/** An in-process Aruvi with its own data directory, which goes away with the test. */
export class TestApp extends Context.Service<TestApp, {
  /** A new browser with no cookies. */
  readonly client: Effect.Effect<Client>
  readonly dataDir: string
  /** The first person `signedUp` made, who invites the rest. */
  readonly admin: { client?: Client }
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
        return TestApp.of({ dataDir, admin: {}, client: Effect.suspend(() => makeClient(handler, ++clients)) })
      })
    ).pipe(Layer.provideMerge(PlatformLive))
}

/** A new browser on the test app. */
export const client = Effect.flatMap(TestApp, (app) => app.client)

/** A new browser, signed up as `email`. */
export const signedUp = (email: string) =>
  Effect.gen(function*() {
    const { admin } = yield* TestApp
    const browser = yield* client
    const made = admin.client === undefined ? undefined : yield* admin.client.json("/api/v1/admin/invites", { method: "POST" })
    const response = yield* browser.signUp(email, made === undefined ? undefined : new URL(made.body.url).searchParams.get("invite")!)
    if (response.status !== 200) return yield* Effect.die(new Error(`Signing up ${email} answered ${response.status}.`))
    admin.client ??= browser
    return browser
  })
