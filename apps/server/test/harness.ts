import { BunHttpServer } from "@effect/platform-bun"
import { Api } from "@aruvi/api/Api"
import { AppConfig } from "@aruvi/core/AppConfig"
import { Effect, Layer } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"
import { Routes, Services } from "../src/App.ts"

export const origin = "http://localhost:4100"

/** A signed-in (or anonymous) browser talking to an in-process Aruvi. */
export interface Client {
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>
  readonly json: <T = any>(path: string, init?: Omit<RequestInit, "body"> & { body?: unknown }) => Promise<{ status: number; body: T }>
  readonly signUp: (email: string, password?: string, name?: string) => Promise<Response>
  readonly signIn: (email: string, password?: string) => Promise<Response>
  /** The typed REST client the web app uses, sending this browser's cookies. Run its calls with `run`. */
  readonly api: HttpApiClient.ForApi<typeof Api>
  /** A `fetch` for full URLs on the app, such as one to give `FetchHttpClient`. */
  readonly webFetch: typeof globalThis.fetch
}

/** Runs a typed client call. Wrap it in `Effect.flip` to check the error a call fails with. */
export const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

export const testPassword = "test-password-123"

export const makeTestApp = (overrides: Partial<AppConfig["Service"]> = {}) => {
  const dataDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-test-"))
  const config = AppConfig.layerTest(dataDir, {
    databasePath: NodePath.join(dataDir, "aruvi.db"),
    publicUrl: origin,
    ...overrides
  })
  const app = Routes.pipe(
    Layer.provideMerge(Services),
    Layer.provide(config),
    Layer.provide(BunHttpServer.layerHttpServices)
  )
  const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true })

  let clients = 0
  const client = (): Client => {
    const cookies = new Map<string, string>()
    // Each client looks like its own browser to the rate limiter.
    const ip = `10.0.${Math.floor(++clients / 250)}.${clients % 250}`
    const doFetch = async (path: string, init: RequestInit = {}) => {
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
    const json = async (path: string, init: Omit<RequestInit, "body"> & { body?: unknown } = {}) => {
      const { body, ...rest } = init
      const response = await doFetch(path, {
        ...rest,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: { "content-type": "application/json", ...(rest.headers as Record<string, string> | undefined) }
      })
      const text = await response.text()
      return { status: response.status, body: text === "" ? undefined : JSON.parse(text) }
    }
    const fetchAsBrowser = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      return doFetch(url.pathname + url.search, init)
    }) as typeof globalThis.fetch
    const api = Effect.runSync(HttpApiClient.make(Api, {
      transformClient: (client) =>
        client.pipe(
          HttpClient.mapRequest(HttpClientRequest.prependUrl(origin)),
          HttpClient.transformResponse(Effect.provideService(FetchHttpClient.Fetch, fetchAsBrowser))
        )
    }).pipe(Effect.provide(FetchHttpClient.layer)))
    return {
      api,
      webFetch: fetchAsBrowser,
      fetch: doFetch,
      json,
      signUp: (email, password = testPassword, name = email.split("@")[0]!) =>
        doFetch("/api/auth/sign-up/email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password, name })
        }),
      signIn: (email, password = testPassword) =>
        doFetch("/api/auth/sign-in/email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password })
        })
    }
  }

  const close = async () => {
    await dispose()
    NodeFs.rmSync(dataDir, { recursive: true, force: true })
  }

  return { client, close, dataDir }
}
