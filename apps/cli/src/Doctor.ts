import { isLoopback } from "@aruvi/api/urls"
import { AppConfig } from "@aruvi/core/AppConfig"
import { Effect, FileSystem, Path, Schema } from "effect"
import { Command } from "effect/cli"
import { HttpClient, HttpClientResponse } from "effect/http"
import { fail, print } from "./Root.ts"

interface Check {
  readonly status: "ok" | "warn" | "fail"
  readonly title: string
  /** What the check found, and for a problem, how to fix it. */
  readonly detail: string
}

const ok = (title: string, detail: string): Check => ({ status: "ok", title, detail })
const warn = (title: string, detail: string): Check => ({ status: "warn", title, detail })
const problem = (title: string, detail: string): Check => ({ status: "fail", title, detail })

const SessionInfo = Schema.Struct({ signupOpen: Schema.Boolean, firstRun: Schema.Boolean })

/** Whether others on this machine can read a file or folder. */
const othersCanRead = (mode: number) => (mode & 0o077) !== 0

const marks = { ok: "✓", warn: "!", fail: "✗" } as const

const doctorCheck = Effect.gen(function*() {
  const config = yield* AppConfig.fromEnv
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const client = yield* HttpClient.HttpClient
  const get = (url: string) => client.get(url).pipe(Effect.timeout("5 seconds"), Effect.option)
  const checks: Array<Check> = []

  const url = new URL(config.publicUrl)
  const local = isLoopback(url.hostname)
  checks.push(
    url.protocol === "https:"
      ? ok("HTTPS", `Aruvi is served at ${config.publicUrl}.`)
      : local
      ? warn("HTTPS", `Only this machine can reach Aruvi at ${config.publicUrl}. To use it elsewhere and connect agents, put it behind a reverse proxy with HTTPS and set ARUVI_PUBLIC_URL to that https:// address.`)
      : problem("HTTPS", `Passwords and sessions travel unencrypted to ${config.publicUrl}. Put Aruvi behind a reverse proxy with HTTPS, such as Caddy, and set ARUVI_PUBLIC_URL to the https:// address.`)
  )

  const localUrl = `http://localhost:${config.port}`
  const health = yield* get(`${localUrl}/health`)
  const running = health._tag === "Some" && health.value.status === 200
  checks.push(running ? ok("Server", `aruvi serve answers on port ${config.port}.`) : problem("Server", `Nothing answers at ${localUrl}. Start it with \`aruvi serve\`, with the same PORT and ARUVI_DATA_DIR as this command.`))

  if (running && !local) {
    const outside = yield* get(`${config.publicUrl}/health`)
    checks.push(
      outside._tag === "None" || outside.value.status !== 200
        ? warn("Public address", `${config.publicUrl}/health didn't answer from this machine. Check the reverse proxy and DNS.`)
        : url.protocol === "https:" && outside.value.headers["strict-transport-security"] === undefined
        ? warn("Public address", "The reverse proxy drops Aruvi's security headers. Let it pass response headers through unchanged.")
        : ok("Public address", `${config.publicUrl} reaches this server.`)
    )
  }

  if (running) {
    const response = yield* get(`${localUrl}/api/v1/session`)
    const session = response._tag === "None"
      ? undefined
      : yield* HttpClientResponse.schemaBodyJson(SessionInfo)(response.value).pipe(Effect.orElseSucceed(() => undefined))
    if (session !== undefined) {
      const { signupOpen, firstRun } = session
      checks.push(
        firstRun
          ? warn("Sign-ups", "There's no account yet, and the first person to sign up becomes the admin. Sign up now.")
          : signupOpen
          ? warn("Sign-ups", "Anyone who finds this server can make an account. Turn sign-ups off on the Admin page, or set ARUVI_DISABLE_SIGNUP=true.")
          : ok("Sign-ups", "Only people you invite can make an account.")
      )
    }
  }

  if (!(yield* fs.exists(config.dataDir).pipe(Effect.orElseSucceed(() => false)))) {
    checks.push(warn("Data folder", `${config.dataDir} doesn't exist yet. aruvi serve creates it on first run.`))
  } else {
    const folder = yield* fs.stat(config.dataDir).pipe(Effect.option)
    const secretFile = path.join(config.dataDir, "auth-secret")
    const secret = yield* fs.stat(secretFile).pipe(Effect.option)
    if (secret._tag === "Some" && othersCanRead(secret.value.mode)) {
      checks.push(problem("Data folder", `Other users on this machine can read the install's secret. Run \`chmod 600 ${secretFile}\`.`))
    } else if (folder._tag === "Some" && othersCanRead(folder.value.mode)) {
      checks.push(warn("Data folder", `Other users on this machine can open ${config.dataDir}, where your library lives. Run \`chmod 700 ${config.dataDir}\`.`))
    } else {
      checks.push(ok("Data folder", `Only you can read ${config.dataDir}.`))
    }
  }

  return checks
})

export const doctor = Command.make(
  "doctor",
  {},
  Effect.fn("aruvi.doctor")(function*() {
    const checks = yield* doctorCheck
    yield* print(checks, (all) => all.map((check) => `${marks[check.status]} ${check.title}: ${check.detail}`).join("\n"))
    const problems = checks.filter((check) => check.status === "fail").length
    if (problems > 0) return yield* fail(problems === 1 ? "Fix the problem above." : `Fix the ${problems} problems above.`)
  })
).pipe(
  Command.withDescription(
    "Check this machine's Aruvi setup: HTTPS, the running server, the public address, sign-ups and who can read the data folder. Run it where `aruvi serve` runs, with the same environment. Exits with 1 when something needs fixing."
  )
)
