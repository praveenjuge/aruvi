import { Clock, Console, Effect, Schema } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { HttpClient, HttpClientRequest } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { print } from "./Root.ts"
import { Aruvi, CLIENT_ID, fail, isOAuthError, postForm, requestTokens, Session, toSignIn } from "./Session.ts"

const DeviceCode = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
  verification_uri_complete: Schema.optional(Schema.String),
  expires_in: Schema.Finite,
  interval: Schema.optional(Schema.Finite)
})

/** `aruvi.example.com` means HTTPS; `localhost:4100` means plain HTTP. */
export const normalizeUrl = (input: string): string | undefined => {
  const withScheme = /^[a-z]+:\/\//i.test(input)
    ? input
    : `${/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(input) ? "http" : "https"}://${input}`
  try {
    const url = new URL(withScheme)
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : undefined
  } catch {
    return undefined
  }
}

/** Opens a page in the default browser, quietly doing nothing when there isn't one. */
const openBrowser = (url: string) =>
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const opener = process.platform === "darwin" ? "open" : "xdg-open"
    yield* spawner.exitCode(ChildProcess.make(opener, [url], { stdout: "ignore", stderr: "ignore" }))
  }).pipe(Effect.ignore)

const login = Command.make(
  "login",
  {
    url: Argument.String("url").pipe(Argument.withDescription("Your Aruvi's address, such as aruvi.example.com")),
    browser: Flag.Boolean("browser").pipe(
      Flag.withDescription("Open the sign-in page in your browser. --no-browser just prints it."),
      Flag.withDefault(true)
    )
  },
  Effect.fn(function*({ browser, url: input }) {
    const url = normalizeUrl(input)
    if (url === undefined) return yield* fail(`${input} doesn't look like a web address.`)
    const session = yield* Session
    const code = yield* postForm(DeviceCode, url, "/api/auth/device/code", {
      client_id: CLIENT_ID,
      scope: "openid profile email offline_access",
      resource: `${url}/api/v1`
    })
    if (isOAuthError(code)) return yield* fail(code.error_description ?? `${url} turned down the sign-in: ${code.error}`)
    const page = code.verification_uri_complete ?? code.verification_uri
    yield* Console.error(`Open this page to sign in, and check it shows ${code.user_code}:\n\n  ${page}\n`)
    if (browser) yield* openBrowser(page)
    yield* Console.error("Waiting for you to choose Connect…")

    let interval = code.interval ?? 5
    const deadline = (yield* Clock.currentTimeMillis) + code.expires_in * 1000
    while ((yield* Clock.currentTimeMillis) < deadline) {
      yield* Effect.sleep(`${interval} seconds`)
      const reply = yield* requestTokens(url, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code })
      if (!isOAuthError(reply)) {
        yield* session.save(yield* toSignIn(url, reply))
        const { user } = yield* (yield* Aruvi).call((client) => client.session.get())
        return yield* print({ url, user }, () => `Signed in to ${url}${user === null ? "" : ` as ${user.email}`}.`)
      }
      if (reply.error === "slow_down") interval += 5
      else if (reply.error === "access_denied") return yield* fail("The sign-in was turned down.")
      else if (reply.error !== "authorization_pending") return yield* fail(reply.error_description ?? `The sign-in failed: ${reply.error}`)
    }
    return yield* fail("The code ran out. Run `aruvi login` again.")
  })
).pipe(
  Command.withDescription("Sign in to your Aruvi through your browser"),
  Command.withExamples([{ command: "aruvi login aruvi.example.com", description: "Sign in to your instance" }])
)

const logout = Command.make("logout", {}, () =>
  Effect.gen(function*() {
    const session = yield* Session
    const signIn = yield* session.load.pipe(Effect.option)
    if (signIn._tag === "Some" && signIn.value.refreshToken !== null) {
      // Revoke the refresh token so a copy of the file can't sign in again. Best effort.
      const http = yield* HttpClient.HttpClient
      yield* http.execute(
        HttpClientRequest.post(`${signIn.value.url}/api/auth/oauth2/revoke`).pipe(
          HttpClientRequest.bodyUrlParams({ token: signIn.value.refreshToken, token_type_hint: "refresh_token", client_id: CLIENT_ID })
        )
      ).pipe(Effect.ignore)
    }
    const removed = yield* session.clear
    yield* print({ signedOut: removed }, () => removed && signIn._tag === "Some" ? `Signed out of ${signIn.value.url}.` : "You weren't signed in.")
  })).pipe(Command.withDescription("Sign out and forget the saved sign-in"))

const whoami = Command.make("whoami", {}, () =>
  Effect.gen(function*() {
    const { url } = yield* (yield* Session).load
    const { user } = yield* (yield* Aruvi).call((client) => client.session.get())
    if (user === null) return yield* fail("Aruvi didn't accept your sign-in. Run `aruvi login` to sign in again.")
    yield* print({ url, user }, () => `${user.name} <${user.email}> on ${url}`)
  })).pipe(Command.withDescription("Show which Aruvi you're signed in to, and as whom"))

export const accountCommands = [login, logout, whoami] as const
