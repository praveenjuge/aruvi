import { Api } from "@aruvi/api/Api"
import { Clock, Config, Context, Effect, FileSystem, Layer, Path, Predicate, Schema } from "effect"
import { CliError } from "effect/cli"
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import * as NodeOs from "node:os"

/** The public client the server seeds for the device flow. */
export const CLIENT_ID = "aruvi-cli"

/** A failure the CLI prints as one plain line, with exit code 1. */
export const fail = (message: string) => Effect.fail(new CliError.UserError({ cause: message, userMessage: message }))

/** What `aruvi login` saves: one instance and its tokens. */
export const SignIn = Schema.Struct({
  url: Schema.String,
  accessToken: Schema.String,
  refreshToken: Schema.NullOr(Schema.String),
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
    Effect.catchTag("HttpClientError", () => fail(`Couldn't reach ${url}. Is Aruvi running there?`))
  )
  // Aruvi only offers agent sign-in over HTTPS or on localhost.
  if (response.status === 404) return yield* fail(`${url} doesn't let apps sign in. Aruvi needs HTTPS for that, or localhost.`)
  return yield* HttpClientResponse.schemaBodyJson(Schema.Union([answer, OAuthError]))(response).pipe(
    Effect.catch(() => fail(`${url} didn't answer like an Aruvi server.`))
  )
})

export const requestTokens = (url: string, fields: Record<string, string>) =>
  postForm(TokenResponse, url, "/api/auth/oauth2/token", { client_id: CLIENT_ID, ...fields })

/** Turns a token response into a sign-in to save. */
export const toSignIn = (url: string, tokens: typeof TokenResponse.Type, previousRefresh: string | null = null) =>
  Effect.map(Clock.currentTimeMillis, (now): SignIn => ({
    url,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? previousRefresh,
    expiresAt: now + (tokens.expires_in ?? 3600) * 1000
  }))

export const isOAuthError = (reply: object): reply is typeof OAuthError.Type => "error" in reply

const decodeSignIn = Schema.decodeUnknownEffect(Schema.fromJsonString(SignIn))

/** The saved sign-in, with access tokens refreshed as they run out. */
export class Session extends Context.Service<Session, {
  readonly load: Effect.Effect<SignIn, CliError.UserError>
  readonly save: (signIn: SignIn) => Effect.Effect<void, CliError.UserError>
  /** Forgets the sign-in. Succeeds with whether there was one. */
  readonly clear: Effect.Effect<boolean, CliError.UserError>
  /** The instance and an access token good for at least another minute. */
  readonly current: Effect.Effect<{ readonly url: string; readonly accessToken: string }, CliError.UserError>
}>()("aruvi/cli/Session") {
  static readonly layer = Layer.effect(
    Session,
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = (yield* ConfigFile).path
      const http = yield* HttpClient.HttpClient
      const unreadable = () => fail(`Couldn't read ${file}. Run \`aruvi login <url>\` to sign in again.`)

      const load = fs.readFileString(file).pipe(
        Effect.catchTag("PlatformError", (error) =>
          error.reason._tag === "NotFound" ? fail("You're not signed in. Run `aruvi login <url>` first.") : unreadable()),
        Effect.flatMap((text) => decodeSignIn(text).pipe(Effect.catchTag("SchemaError", unreadable)))
      )

      const save = (signIn: SignIn) =>
        Effect.gen(function*() {
          yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 })
          yield* fs.writeFileString(file, JSON.stringify(signIn, null, 2) + "\n", { mode: 0o600 })
          // `mode` only applies when the file is created, so tighten an older file too.
          yield* fs.chmod(file, 0o600)
        }).pipe(Effect.catchTag("PlatformError", () => fail(`Couldn't save your sign-in to ${file}.`)))

      const clear = fs.remove(file).pipe(
        Effect.as(true),
        Effect.catchTag("PlatformError", (error) => error.reason._tag === "NotFound" ? Effect.succeed(false) : fail(`Couldn't remove ${file}.`))
      )

      const expired = () => fail("Your sign-in has run out. Run `aruvi login` to sign in again.")

      const current = Effect.gen(function*() {
        const signIn = yield* load
        const now = yield* Clock.currentTimeMillis
        if (signIn.expiresAt - 60_000 > now) return signIn
        if (signIn.refreshToken === null) return yield* expired()
        const reply = yield* requestTokens(signIn.url, {
          grant_type: "refresh_token",
          refresh_token: signIn.refreshToken,
          resource: `${signIn.url}/api/v1`
        })
        if (isOAuthError(reply)) return yield* expired()
        const fresh = yield* toSignIn(signIn.url, reply, signIn.refreshToken)
        yield* save(fresh)
        return fresh
      }).pipe(Effect.provideService(HttpClient.HttpClient, http))

      return Session.of({ load, save, clear, current })
    })
  )
}

const makeClient = (httpClient: HttpClient.HttpClient.With<HttpClientError.HttpClientError | CliError.UserError>) => HttpApiClient.makeWith(Api, { httpClient })
export type ApiClient = Effect.Success<ReturnType<typeof makeClient>>

/** The typed REST client, signed in as the saved user. */
export class Aruvi extends Context.Service<Aruvi, {
  /** Calls the API and turns any failure into a message for the person at the terminal. */
  readonly call: <A, E>(f: (client: ApiClient) => Effect.Effect<A, E>) => Effect.Effect<A, CliError.UserError>
  /** A signed-in GET outside the typed API, such as an export download. */
  readonly get: (path: string) => Effect.Effect<HttpClientResponse.HttpClientResponse, CliError.UserError>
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

      const explain = (error: unknown) =>
        Effect.flatMap(session.load, ({ url }) => {
          if (error instanceof CliError.UserError) return Effect.fail(error)
          if (Predicate.isTagged(error, "Unauthorized")) return fail("Aruvi didn't accept your sign-in. Run `aruvi login` to sign in again.")
          if (Predicate.isTagged(error, "HttpClientError")) return fail(`Couldn't reach ${url}. Is Aruvi running there?`)
          if (Predicate.isTagged(error, "SchemaError")) {
            return fail(`${url} answered in a way this CLI doesn't understand. Is it the same version as the CLI?`)
          }
          if (Predicate.hasProperty(error, "message") && Predicate.isString(error.message)) return fail(error.message)
          return fail("Something went wrong.")
        })

      return Aruvi.of({
        call: (f) => Effect.catch(f(client), explain),
        get: (path) =>
          http.get(path).pipe(
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.catch(explain)
          )
      })
    })
  )
}
