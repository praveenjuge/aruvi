import { Api } from "@aruvi/core/api/Api"
import { Context, Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Reactivity } from "effect/reactivity"

/** Query keys pushed from the server and invalidated after each change. */
export const Keys = {
  session: "session",
  items: "items",
  folders: "folders",
  tags: "tags",
  activity: "activity",
  settings: "settings"
} as const

/**
 * The typed client for Aruvi's REST API, generated from its definition. A 401
 * anywhere means the session ended, so the app re-checks it and shows sign-in.
 */
export class ApiClient extends Context.Service<ApiClient, HttpApiClient.ForApi<typeof Api>>()("aruvi/web/ApiClient") {
  static readonly layer = Layer.effect(
    ApiClient,
    Effect.gen(function*() {
      const reactivity = yield* Reactivity.Reactivity
      return yield* HttpApiClient.make(Api, {
        transformClient: (client) =>
          client.pipe(
            HttpClient.mapRequest(HttpClientRequest.prependUrl(globalThis.location?.origin ?? "")),
            HttpClient.tap((response) =>
              response.status === 401 && !response.request.url.endsWith("/api/v1/session")
                ? reactivity.invalidate([Keys.session])
                : Effect.void
            )
          )
      })
    })
  )
}
