import { Api } from "@aruvi/api/Api"
import { Context, Effect, Layer, Predicate } from "effect"
import { HttpClient, type HttpClientError, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Connection, ConnectionError } from "./Connection.ts"
import { strings } from "./strings.ts"

const makeClient = (httpClient: HttpClient.HttpClient.With<HttpClientError.HttpClientError | ConnectionError>) => HttpApiClient.makeWith(Api, { httpClient })
export type ApiClient = Effect.Success<ReturnType<typeof makeClient>>

export interface PageToSave {
  readonly url: string
  readonly title?: string | undefined
  readonly html?: string | undefined
}

export const isSaveable = (url: string | undefined): url is string => url !== undefined && /^https?:\/\//i.test(url)

export class Aruvi extends Context.Service<Aruvi, {
  readonly call: <A, E>(f: (client: ApiClient) => Effect.Effect<A, E>) => Effect.Effect<A, ConnectionError>
}>()("aruvi/extension/Aruvi") {
  static readonly layer = Layer.effect(
    Aruvi,
    Effect.gen(function*() {
      const connection = yield* Connection
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequestEffect((request) =>
          Effect.map(connection.current, ({ accessToken, url }) =>
            request.pipe(HttpClientRequest.prependUrl(url), HttpClientRequest.bearerToken(accessToken))))
      )
      const client = yield* makeClient(http)

      const explain = (error: unknown): Effect.Effect<never, ConnectionError> => {
        if (error instanceof ConnectionError) return Effect.fail(error)
        if (Predicate.isTagged(error, "Unauthorized")) {
          return Effect.flatMap(connection.state, (state) =>
            connection.set({ _tag: "Disconnected", lastUrl: state._tag === "Disconnected" ? state.lastUrl : state.url })).pipe(
              Effect.andThen(Effect.fail(new ConnectionError({ message: strings.errors.signedOut, signedOut: true })))
            )
        }
        if (Predicate.isTagged(error, "HttpClientError")) {
          return Effect.flatMap(connection.state, (state) =>
            Effect.fail(new ConnectionError({ message: strings.errors.unreachable(state._tag === "Disconnected" ? "Aruvi" : state.url), signedOut: false })))
        }
        if (Predicate.hasProperty(error, "message") && Predicate.isString(error.message)) {
          return Effect.fail(new ConnectionError({ message: error.message, signedOut: false }))
        }
        return Effect.fail(new ConnectionError({ message: strings.errors.unknown, signedOut: false }))
      }

      return Aruvi.of({ call: (f) => Effect.catch(f(client), explain) })
    })
  )
}
