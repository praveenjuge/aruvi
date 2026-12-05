import { CLI_CLIENT_ID } from "@aruvi/api/Authorization"
import { isLoopback } from "@aruvi/api/urls"
import { Console, Duration, Effect, Option, Redacted, Schedule, Schema, SchemaIssue, SchemaTransformation } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { HttpClient, HttpClientRequest } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { fail, print } from "./Root.ts"
import { Aruvi, isOAuthError, postForm, requestTokens, Session, toSignIn } from "./Session.ts"

const DeviceCode = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
  verification_uri_complete: Schema.optional(Schema.String),
  expires_in: Schema.Finite,
  interval: Schema.optional(Schema.Finite)
})

/** An Aruvi's address as its origin. `aruvi.example.com` means HTTPS; `localhost:4100` means plain HTTP. */
export const InstanceUrl = Schema.String.pipe(Schema.decodeTo(
  Schema.String,
  SchemaTransformation.transformEffect({
    decode: (input, options) => {
      const host = input.replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0] ?? ""
      const withScheme = /^[a-z]+:\/\//i.test(input) ? input : `${isLoopback(host) ? "http" : "https"}://${input}`
      const url = URL.parse(withScheme)
      return url !== null && (url.protocol === "http:" || url.protocol === "https:")
        ? Effect.succeed(url.origin)
        : Effect.fail(new SchemaIssue.InvalidValue({ message: `${input} doesn't look like a web address.` }, input, options))
    },
    encode: Effect.succeed
  })
))

/** Opens a page in the default browser, quietly doing nothing when there isn't one. */
const openBrowser = Effect.fnUntraced(function*(url: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const opener = process.platform === "darwin" ? "open" : "xdg-open"
  yield* spawner.exitCode(ChildProcess.make(opener, [url], { stdout: "ignore", stderr: "ignore" }))
}, (effect) => Effect.ignore(effect))

const login = Command.make(
  "login",
  {
    url: Argument.String("url").pipe(
      Argument.withDescription("Your Aruvi's address, such as aruvi.example.com"),
      Argument.withSchema(InstanceUrl)
    ),
    browser: Flag.Boolean("browser").pipe(
      Flag.withDescription("Open the sign-in page in your browser. --no-browser just prints it."),
      Flag.withDefault(true)
    )
  },
  Effect.fn("aruvi.login")(function*({ browser, url }) {
    const session = yield* Session
    const code = yield* postForm(DeviceCode, url, "/api/auth/device/code", {
      client_id: CLI_CLIENT_ID,
      scope: "openid profile email offline_access",
      resource: `${url}/api/v1`
    })
    if (isOAuthError(code)) return yield* fail(code.error_description ?? `${url} turned down the sign-in: ${code.error}`)
    const page = code.verification_uri_complete ?? code.verification_uri
    yield* Console.error(`Open this page to sign in, and check it shows ${code.user_code}:\n\n  ${page}\n`)
    if (browser) yield* openBrowser(page)
    yield* Console.error("Waiting for you to choose Connect…")

    // Ask at the interval the server gives, a little slower each time it says `slow_down`.
    let interval = code.interval ?? 5
    const poll = requestTokens(url, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code })
    const waiting = (reply: Effect.Success<typeof poll>) =>
      isOAuthError(reply) && (reply.error === "authorization_pending" || reply.error === "slow_down")
    const reply = yield* Effect.sleep(Duration.seconds(interval)).pipe(
      Effect.andThen(poll),
      Effect.repeat({
        schedule: Schedule.forever.pipe(
          Schedule.setInputType<Effect.Success<typeof poll>>(),
          Schedule.modifyDelay(({ input }) =>
            Effect.sync(() => {
              if (isOAuthError(input) && input.error === "slow_down") interval += 5
              return Duration.seconds(interval)
            }))
        ),
        while: waiting
      }),
      Effect.timeoutOption(Duration.seconds(code.expires_in))
    )
    if (Option.isNone(reply)) return yield* fail("The code ran out. Run `aruvi login` again.")
    const answer = reply.value
    if (isOAuthError(answer)) {
      return yield* fail(answer.error === "access_denied" ? "The sign-in was turned down." : answer.error_description ?? `The sign-in failed: ${answer.error}`)
    }
    yield* session.save(yield* toSignIn(url, answer))
    const { user } = yield* (yield* Aruvi).call((client) => client.session.get())
    return yield* print({ url, user }, () => `Signed in to ${url}${user === null ? "" : ` as ${user.email}`}.`)
  })
).pipe(
  Command.withDescription("Sign in to your Aruvi through your browser"),
  Command.withExamples([{ command: "aruvi login aruvi.example.com", description: "Sign in to your instance" }])
)

const logout = Command.make(
  "logout",
  {},
  Effect.fn("aruvi.logout")(function*() {
    const session = yield* Session
    const signIn = yield* session.load.pipe(Effect.option)
    if (Option.isSome(signIn) && signIn.value.refreshToken !== null) {
      // Revoke the refresh token so a copy of the file can't sign in again. Best effort.
      const http = yield* HttpClient.HttpClient
      yield* http.execute(
        HttpClientRequest.post(`${signIn.value.url}/api/auth/oauth2/revoke`).pipe(
          HttpClientRequest.bodyUrlParams({
            token: Redacted.value(signIn.value.refreshToken),
            token_type_hint: "refresh_token",
            client_id: CLI_CLIENT_ID
          })
        )
      ).pipe(Effect.ignore)
    }
    const removed = yield* session.clear
    yield* print({ signedOut: removed }, () => removed && Option.isSome(signIn) ? `Signed out of ${signIn.value.url}.` : "You weren't signed in.")
  })
).pipe(Command.withDescription("Sign out and forget the saved sign-in"))

const whoami = Command.make(
  "whoami",
  {},
  Effect.fn("aruvi.whoami")(function*() {
    const { url } = yield* (yield* Session).load
    const { user } = yield* (yield* Aruvi).call((client) => client.session.get())
    if (user === null) return yield* fail("Aruvi didn't accept your sign-in. Run `aruvi login` to sign in again.")
    yield* print({ url, user }, () => `${user.name} <${user.email}> on ${url}`)
  })
).pipe(Command.withDescription("Show which Aruvi you're signed in to, and as whom"))

export const accountCommands = [login, logout, whoami] as const
