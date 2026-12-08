import { EXTENSION_CLIENTS } from "@aruvi/api/Authorization"
import { Clock, Context, Effect, Layer, Redacted, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { strings } from "./strings.ts"
import { WebExtension } from "./WebExtension.ts"

const Token = Schema.RedactedFromValue(Schema.String)

/** The tab the person was on when they chose Connect, saved once they approve. */
export const ReturnTab = Schema.Struct({
  id: Schema.Finite,
  windowId: Schema.NullOr(Schema.Finite),
  url: Schema.String,
  title: Schema.String
})
export type ReturnTab = typeof ReturnTab.Type

/** Where the extension stands with an Aruvi, kept in the browser's extension storage. */
export const ConnectionState = Schema.Union([
  Schema.TaggedStruct("Disconnected", {
    lastUrl: Schema.NullOr(Schema.String),
    /** Why the last connect ended without a sign-in, to show in the popup. */
    notice: Schema.optional(Schema.String)
  }),
  Schema.TaggedStruct("Connecting", {
    url: Schema.String,
    userCode: Schema.String,
    deviceCode: Token,
    /** Seconds between asks, as the server wants. */
    interval: Schema.Finite,
    /** When the code runs out, in milliseconds since the epoch. */
    expiresAt: Schema.Finite,
    approveTabId: Schema.NullOr(Schema.Finite),
    returnTab: Schema.NullOr(ReturnTab)
  }),
  Schema.TaggedStruct("Connected", {
    url: Schema.String,
    email: Schema.String,
    accessToken: Token,
    refreshToken: Schema.NullOr(Token),
    expiresAt: Schema.Finite
  })
])
export type ConnectionState = typeof ConnectionState.Type
export type Connected = Extract<ConnectionState, { _tag: "Connected" }>
export type Connecting = Extract<ConnectionState, { _tag: "Connecting" }>

const disconnected: ConnectionState = { _tag: "Disconnected", lastUrl: null }

/** The extension can't reach Aruvi or isn't signed in. `message` is for the person. */
export class ConnectionError extends Schema.TaggedError<ConnectionError>()("ConnectionError", {
  message: Schema.String,
  /** True when the person has to connect again. */
  signedOut: Schema.Boolean
}) {}

const DeviceCode = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
  verification_uri_complete: Schema.optional(Schema.String),
  expires_in: Schema.Finite,
  interval: Schema.optional(Schema.Finite)
})

export const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(Schema.Finite)
})
export type TokenResponse = typeof TokenResponse.Type

export const OAuthError = Schema.Struct({ error: Schema.String, error_description: Schema.optional(Schema.String) })
export const isOAuthError = Schema.is(OAuthError)

const key = "connection"
const encode = Schema.encodeEffect(ConnectionState)
const decode = Schema.decodeUnknownEffect(ConnectionState)

/**
 * The sign-in to one Aruvi: the device flow that starts it, the tokens it
 * gives, and refreshing them as they run out.
 */
export class Connection extends Context.Service<Connection, {
  readonly state: Effect.Effect<ConnectionState>
  readonly changes: Stream.Stream<ConnectionState>
  readonly set: (state: ConnectionState) => Effect.Effect<void>
  /** Asks Aruvi for a device code, for the person to approve in a tab. */
  readonly requestCode: (url: string) => Effect.Effect<typeof DeviceCode.Type, ConnectionError>
  /** Asks once whether the code was approved: tokens, or the OAuth error such as `authorization_pending`. */
  readonly exchange: (url: string, deviceCode: Redacted.Redacted<string>) => Effect.Effect<TokenResponse | typeof OAuthError.Type, ConnectionError>
  /** Turns approved tokens into a saved sign-in, looking up whose they are. */
  readonly complete: (url: string, tokens: TokenResponse) => Effect.Effect<Connected, ConnectionError>
  /** The Aruvi and an access token good for at least another minute. */
  readonly current: Effect.Effect<{ readonly url: string; readonly accessToken: Redacted.Redacted<string> }, ConnectionError>
  /** Forgets the sign-in, revoking it on the server when it can. */
  readonly disconnect: Effect.Effect<void>
}>()("aruvi/extension/Connection") {
  static readonly layer = Layer.effect(
    Connection,
    Effect.gen(function*() {
      const browser = yield* WebExtension
      const http = yield* HttpClient.HttpClient
      const client = EXTENSION_CLIENTS[browser.family]

      const parse = (value: unknown) => decode(value).pipe(Effect.orElseSucceed(() => disconnected))
      const state = browser.storage.get(key).pipe(Effect.orElseSucceed(() => undefined), Effect.flatMap(parse))
      const set = (next: ConnectionState) =>
        encode(next).pipe(Effect.flatMap((value) => browser.storage.set(key, value)), Effect.orDie)
      const changes = browser.storage.changes(key).pipe(Stream.mapEffect(parse))

      const unreachable = (url: string) => new ConnectionError({ message: strings.errors.unreachable(url), signedOut: false })

      const postForm = <A>(answer: Schema.Codec<A, unknown>, url: string, path: string, fields: Record<string, string>) =>
        Effect.gen(function*() {
          const response = yield* http.execute(
            HttpClientRequest.post(url + path).pipe(HttpClientRequest.bodyUrlParams({ client_id: client.clientId, ...fields }))
          ).pipe(Effect.mapError(() => unreachable(url)))
          // Aruvi only offers agent sign-in over HTTPS or on localhost.
          if (response.status === 404) return yield* new ConnectionError({ message: strings.errors.noAgents(url), signedOut: false })
          return yield* HttpClientResponse.schemaBodyJson(Schema.Union([answer, OAuthError]))(response).pipe(
            Effect.mapError(() => new ConnectionError({ message: strings.errors.notAruvi(url), signedOut: false }))
          )
        })

      const requestCode = (url: string) =>
        postForm(DeviceCode, url, "/api/auth/device/code", {
          scope: "openid profile email offline_access",
          resource: `${url}/api/v1`
        }).pipe(Effect.filterOrFail(
          (reply): reply is typeof DeviceCode.Type => !isOAuthError(reply),
          (reply) =>
            new ConnectionError({
              message: isOAuthError(reply) ? reply.error_description ?? strings.errors.refused(reply.error) : strings.errors.unknown,
              signedOut: false
            })
        ))

      const tokens = (url: string, fields: Record<string, string>) => postForm(TokenResponse, url, "/api/auth/oauth2/token", fields)

      const exchange = (url: string, deviceCode: Redacted.Redacted<string>) =>
        tokens(url, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: Redacted.value(deviceCode) })

      const toConnected = (url: string, email: string, reply: TokenResponse, previousRefresh: Redacted.Redacted<string> | null) =>
        Effect.map(Clock.currentTimeMillis, (now): Connected => ({
          _tag: "Connected",
          url,
          email,
          accessToken: Redacted.make(reply.access_token),
          refreshToken: reply.refresh_token === undefined ? previousRefresh : Redacted.make(reply.refresh_token),
          expiresAt: now + (reply.expires_in ?? 3600) * 1000
        }))

      const Session = Schema.Struct({ user: Schema.NullOr(Schema.Struct({ email: Schema.String })) })
      const complete = (url: string, reply: TokenResponse) =>
        Effect.gen(function*() {
          const response = yield* http.execute(
            HttpClientRequest.get(`${url}/api/v1/session`).pipe(HttpClientRequest.bearerToken(reply.access_token))
          ).pipe(Effect.mapError(() => unreachable(url)))
          const session = yield* HttpClientResponse.schemaBodyJson(Session)(response).pipe(Effect.mapError(() => unreachable(url)))
          const connected = yield* toConnected(url, session.user?.email ?? "", reply, null)
          yield* set(connected)
          return connected
        })

      const signedOut = (url: string) =>
        set({ _tag: "Disconnected", lastUrl: url }).pipe(
          Effect.andThen(Effect.fail(new ConnectionError({ message: strings.errors.signedOut, signedOut: true })))
        )

      const current = Effect.gen(function*() {
        const now = yield* state
        if (now._tag !== "Connected") return yield* new ConnectionError({ message: strings.errors.notConnected, signedOut: true })
        if (now.expiresAt - 60_000 > (yield* Clock.currentTimeMillis)) return now
        if (now.refreshToken === null) return yield* signedOut(now.url)
        const reply = yield* tokens(now.url, {
          grant_type: "refresh_token",
          refresh_token: Redacted.value(now.refreshToken),
          resource: `${now.url}/api/v1`
        })
        if (isOAuthError(reply)) return yield* signedOut(now.url)
        const fresh = yield* toConnected(now.url, now.email, reply, now.refreshToken)
        yield* set(fresh)
        return fresh
      })

      const disconnect = Effect.gen(function*() {
        const now = yield* state
        const lastUrl = now._tag === "Disconnected" ? now.lastUrl : now.url
        if (now._tag === "Connected" && now.refreshToken !== null) {
          // Revoke the refresh token so a copy of the extension's storage can't sign in again. Best effort.
          yield* http.execute(
            HttpClientRequest.post(`${now.url}/api/auth/oauth2/revoke`).pipe(HttpClientRequest.bodyUrlParams({
              token: Redacted.value(now.refreshToken),
              token_type_hint: "refresh_token",
              client_id: client.clientId
            }))
          ).pipe(Effect.ignore)
        }
        yield* set({ _tag: "Disconnected", lastUrl })
      })

      return Connection.of({ state, changes, set, requestCode, exchange, complete, current, disconnect })
    })
  )
}
