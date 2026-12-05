import { Api } from "@aruvi/api/Api"
import { CLI_CLIENT_ID } from "@aruvi/api/Authorization"
import { Clock, Config, Context, Effect, FileSystem, Layer, Path, Predicate, Redacted, Schema } from "effect"
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import * as NodeOs from "node:os"
import { type AruviError, ConfigFileFailed, NotSignedIn, Refused, SignInRejected, Unreachable } from "./Errors.ts"

const Token = Schema.RedactedFromValue(Schema.String)

/** What `aruvi login` saves: one instance and its tokens, kept out of logs and errors. */
export const SignIn = Schema.Struct({
  url: Schema.String,
  accessToken: Token,
  refreshToken: Schema.NullOr(Token),
  /** When the access token runs out, in milliseconds since the epoch. */
  expiresAt: Schema.Finite
})
export type SignIn = typeof SignIn.Type

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(Schema.Finite)
})
export const OAuthError = Schema.Struct({ error: Schema.String, error_description: Schema.optional(Schema.String) })
export const isOAuthError = Schema.is(OAuthError)

/** Where the sign-in is kept: `$XDG_CONFIG_HOME/aruvi/config.json`, else `~/.config/aruvi/config.json`. */
export class ConfigFile extends Context.Service<ConfigFile, { readonly path: string }>()("aruvi/cli/ConfigFile") {
  static readonly layer = Layer.effect(
    ConfigFile,
    Effect.gen(function*() {
      const path = yield* Path.Path
      const base = yield* Config.String("XDG_CONFIG_HOME").pipe(Config.withDefault(path.join(NodeOs.homedir(), ".config")))
      return { path: path.join(base, "aruvi", "config.json") }
    })
  )
}

/** Posts a form to one of Better Auth's OAuth endpoints. Succeeds with its answer or its OAuth error. */
export const postForm = Effect.fnUntraced(function*<A>(
  answer: Schema.Codec<A, unknown>,
  url: string,
  path: string,
  fields: Record<string, string>
) {
  const http = yield* HttpClient.HttpClient
  const response = yield* http.execute(HttpClientRequest.post(url + path).pipe(HttpClientRequest.bodyUrlParams(fields))).pipe(
    Effect.mapError(() => new Unreachable({ url, reason: "offline" }))
  )
  // Aruvi only offers agent sign-in over HTTPS or on localhost.
  if (response.status === 404) return yield* new Unreachable({ url, reason: "no-agents" })
  return yield* HttpClientResponse.schemaBodyJson(Schema.Union([answer, OAuthError]))(response).pipe(
    Effect.mapError(() => new Unreachable({ url, reason: "not-aruvi" }))
  )
})

export const requestTokens = (url: string, fields: Record<string, string>) =>
  postForm(TokenResponse, url, "/api/auth/oauth2/token", { client_id: CLI_CLIENT_ID, ...fields })

/** Turns a token response into a sign-in to save. */
export const toSignIn = (url: string, tokens: typeof TokenResponse.Type, previousRefresh: Redacted.Redacted<string> | null = null) =>
  Effect.map(Clock.currentTimeMillis, (now): SignIn => ({
    url,
    accessToken: Redacted.make(tokens.access_token),
    refreshToken: tokens.refresh_token === undefined ? previousRefresh : Redacted.make(tokens.refresh_token),
    expiresAt: now + (tokens.expires_in ?? 3600) * 1000
  }))

const SignInFile = Schema.fromJsonString(SignIn)
const decodeSignIn = Schema.decodeUnknownEffect(SignInFile)
const encodeSignIn = Schema.encodeEffect(SignInFile)

/** The saved sign-in, with access tokens refreshed as they run out. */
export class Session extends Context.Service<Session, {
  readonly load: Effect.Effect<SignIn, NotSignedIn | ConfigFileFailed>
  readonly save: (signIn: SignIn) => Effect.Effect<void, ConfigFileFailed>
  /** Forgets the sign-in. Succeeds with whether there was one. */
  readonly clear: Effect.Effect<boolean, ConfigFileFailed>
  /** The instance and an access token good for at least another minute. */
  readonly current: Effect.Effect<
    { readonly url: string; readonly accessToken: Redacted.Redacted<string> },
    NotSignedIn | ConfigFileFailed | SignInRejected | Unreachable
  >
}>()("aruvi/cli/Session") {
  static readonly layer = Layer.effect(
    Session,
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = (yield* ConfigFile).path
      const http = yield* HttpClient.HttpClient
      const failed = (action: "read" | "save" | "remove") => () => Effect.fail(new ConfigFileFailed({ path: file, action }))

      const load = fs.readFileString(file).pipe(
        Effect.catchTag("PlatformError", (error): Effect.Effect<never, NotSignedIn | ConfigFileFailed> =>
          error.reason._tag === "NotFound" ? Effect.fail(new NotSignedIn()) : failed("read")()),
        Effect.flatMap((text) => decodeSignIn(text).pipe(Effect.catchTag("SchemaError", failed("read"))))
      )

      // `mode` keeps the file readable only by its owner.
      const save = (signIn: SignIn) =>
        Effect.gen(function*() {
          const text = yield* encodeSignIn(signIn).pipe(Effect.orDie)
          yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 })
          yield* fs.writeFileString(file, text + "\n", { mode: 0o600 })
        }).pipe(Effect.catchTag("PlatformError", failed("save")))

      const clear = fs.remove(file).pipe(
        Effect.as(true),
        Effect.catchTag("PlatformError", (error) => error.reason._tag === "NotFound" ? Effect.succeed(false) : failed("remove")())
      )

      const current = Effect.gen(function*() {
        const signIn = yield* load
        const now = yield* Clock.currentTimeMillis
        if (signIn.expiresAt - 60_000 > now) return signIn
        if (signIn.refreshToken === null) return yield* new SignInRejected({ reason: "expired" })
        const reply = yield* requestTokens(signIn.url, {
          grant_type: "refresh_token",
          refresh_token: Redacted.value(signIn.refreshToken),
          resource: `${signIn.url}/api/v1`
        })
        if (isOAuthError(reply)) return yield* new SignInRejected({ reason: "expired" })
        const fresh = yield* toSignIn(signIn.url, reply, signIn.refreshToken)
        yield* save(fresh)
        return fresh
      }).pipe(Effect.provideService(HttpClient.HttpClient, http))

      return Session.of({ load, save, clear, current })
    })
  )
}

const isAruviError = (error: unknown): error is AruviError =>
  error instanceof NotSignedIn || error instanceof ConfigFileFailed || error instanceof SignInRejected ||
  error instanceof Unreachable || error instanceof Refused

const makeClient = (
  httpClient: HttpClient.HttpClient.With<HttpClientError.HttpClientError | NotSignedIn | ConfigFileFailed | SignInRejected | Unreachable>
) =>
  HttpApiClient.makeWith(Api, { httpClient })
export type ApiClient = Effect.Success<ReturnType<typeof makeClient>>

/** The typed REST client, signed in as the saved user. */
export class Aruvi extends Context.Service<Aruvi, {
  /** Calls the API, explaining any failure in a way the person at the terminal can act on. */
  readonly call: <A, E>(f: (client: ApiClient) => Effect.Effect<A, E>) => Effect.Effect<A, AruviError>
}>()("aruvi/cli/Aruvi") {
  static readonly layer = Layer.effect(
    Aruvi,
    Effect.gen(function*() {
      const session = yield* Session
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequestEffect((request) =>
          Effect.map(session.current, ({ accessToken, url }) =>
            request.pipe(HttpClientRequest.prependUrl(url), HttpClientRequest.bearerToken(accessToken))))
      )
      const client = yield* makeClient(http)

      const explain = (error: unknown): Effect.Effect<never, AruviError> =>
        Effect.flatMap(session.load, ({ url }) => {
          // Errors from the session already say what to do.
          if (isAruviError(error)) return Effect.fail(error)
          if (Predicate.isTagged(error, "Unauthorized")) return Effect.fail(new SignInRejected({ reason: "rejected" }))
          if (Predicate.isTagged(error, "HttpClientError")) return Effect.fail(new Unreachable({ url, reason: "offline" }))
          if (Predicate.isTagged(error, "SchemaError")) return Effect.fail(new Unreachable({ url, reason: "other-version" }))
          if (Predicate.hasProperty(error, "message") && Predicate.isString(error.message)) return Effect.fail(new Refused({ reason: error.message }))
          return Effect.die(error)
        })

      return Aruvi.of({ call: (f) => Effect.catch(f(client), explain) })
    })
  )
}
