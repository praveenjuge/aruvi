/**
 * Talks to a running Aruvi the way a browser or a script would: people with a
 * session cookie, fresh instances, and the `aruvi` command.
 */
import { spawn } from "node:child_process"
import * as NodeFs from "node:fs"
import * as NodeNet from "node:net"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"
import * as NodeZlib from "node:zlib"

export const root = NodePath.resolve(import.meta.dirname, "../..")
export const password = "test-password-123"
export const adminEmail = "admin@aruvi.test"

let counter = 0
/** An email no other test uses, so each test makes its own account. */
export const uniqueEmail = (label: string) => `${label}-${Date.now()}-${process.pid}-${++counter}@aruvi.test`

/**
 * Aruvi trusts loopback as a proxy, so a forwarded address makes each request
 * look like its own visitor to the sign-in rate limiter.
 */
export const visitorIp = () => `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`

type Init = Omit<RequestInit, "body"> & { readonly body?: unknown }

/** Someone signed in to an Aruvi, sending their session cookie with every request. */
export interface Person {
  readonly origin: string
  readonly email: string
  readonly name: string
  /** The session cookie's name and value, to hand to a browser. */
  readonly cookies: ReadonlyArray<{ readonly name: string; readonly value: string }>
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>
  /** Sends `body` as JSON and parses the answer, if any. */
  readonly json: <T = any>(path: string, init?: Init) => Promise<{ status: number; body: T }>
}

const cookiesOf = (response: Response) =>
  response.headers.getSetCookie().map((header) => {
    const [pair] = header.split(";")
    const [name, ...value] = pair!.split("=")
    return { name: name!.trim(), value: value.join("=") }
  }).filter((cookie) => cookie.value !== "")

/** A visitor with no session, who keeps whatever cookies Aruvi gives them. */
export const visitor = (origin: string) => {
  const jar = new Map<string, string>()
  const ip = visitorIp()
  const doFetch = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (jar.size > 0 && !headers.has("cookie")) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "))
    if (!headers.has("origin")) headers.set("origin", origin)
    headers.set("x-forwarded-for", ip)
    const response = await fetch(path.startsWith("http") ? path : origin + path, { ...init, headers, redirect: "manual" })
    for (const cookie of cookiesOf(response)) jar.set(cookie.name, cookie.value)
    return response
  }
  const json = async <T = any>(path: string, init: Init = {}) => {
    const { body, ...rest } = init
    const headers = new Headers(rest.headers)
    if (body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json")
    const response = await doFetch(path, { ...rest, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const text = await response.text()
    return { status: response.status, body: (text === "" ? undefined : JSON.parse(text)) as T }
  }
  return { fetch: doFetch, json, cookies: () => [...jar].map(([name, value]) => ({ name, value })) }
}

const person = (origin: string, email: string, name: string, client: ReturnType<typeof visitor>): Person => ({
  origin,
  email,
  name,
  cookies: client.cookies(),
  fetch: client.fetch,
  json: client.json
})

/** Creates an account and returns its owner, signed in. Fails if Aruvi refuses. */
export const signUp = async (origin: string, email = uniqueEmail("person"), name = "Test Person"): Promise<Person> => {
  const client = visitor(origin)
  const response = await client.json("/api/auth/sign-up/email", { method: "POST", body: { email, password, name } })
  if (response.status !== 200) throw new Error(`Signing up ${email} failed: ${response.status} ${JSON.stringify(response.body)}`)
  return person(origin, email, name, client)
}

export const signIn = async (origin: string, email: string, name = "Test Person"): Promise<Person> => {
  const client = visitor(origin)
  const response = await client.json("/api/auth/sign-in/email", { method: "POST", body: { email, password } })
  if (response.status !== 200) throw new Error(`Signing in ${email} failed: ${response.status} ${JSON.stringify(response.body)}`)
  return person(origin, email, name, client)
}

/**
 * The instance's admin: the first account, made by whichever test gets there
 * first. A worker that loses the race can sign in before the winner's sign-up
 * has made the account admin, so it waits until it is.
 */
export const admin = async (origin: string): Promise<Person> => {
  const client = visitor(origin)
  const created = await client.json("/api/auth/sign-up/email", { method: "POST", body: { email: adminEmail, password, name: "Admin" } })
  const who = created.status === 200 ? person(origin, adminEmail, "Admin", client) : await signIn(origin, adminEmail, "Admin")
  await eventually(async () => (await who.json("/api/v1/session")).body.user?.role === "admin" || undefined, 5_000)
  return who
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo
      server.close(() => resolve(port))
    })
  })

/** Starts Aruvi on a free port. Says whether it exited early, if it never got healthy. */
const launch = async (env: Record<string, string>) => {
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const dataDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-e2e-"))
  const server = spawn("bun", [NodePath.join(import.meta.dirname, "serve.ts")], {
    cwd: root,
    env: { ...process.env, ...env, PORT: String(port), ARUVI_E2E_DATA_DIR: dataDir },
    stdio: ["ignore", "ignore", "inherit"]
  })
  const exited = new Promise((resolve) => server.once("exit", resolve))
  const stop = async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill()
    await exited
    NodeFs.rmSync(dataDir, { recursive: true, force: true })
  }
  // Each check gives up after a second, so a stuck request can't outlast the deadline.
  const healthy = () => fetch(`${origin}/health`, { signal: AbortSignal.timeout(1_000) }).then((r) => r.ok, () => false)
  const deadline = Date.now() + 15_000
  while (!(await healthy())) {
    if (Date.now() > deadline || server.exitCode !== null) {
      const exitedEarly = server.exitCode !== null
      // A server that never got healthy still goes, with its data, before the test fails.
      await stop()
      return { started: false as const, exitedEarly, origin }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return {
    started: true as const,
    origin,
    /** Where this Aruvi keeps its database and files, gone once it stops. */
    dataDir,
    stop
  }
}

/**
 * Starts an Aruvi of its own, still on its first run, for a test that changes
 * the whole instance: the first account, sign-ups or the instance's AI.
 * Another process can take the free port before Aruvi binds it, so one that
 * exits at once gets another try on a new port.
 */
export const startAruvi = async (env: Record<string, string> = {}) => {
  for (let attempt = 1; ; attempt++) {
    const aruvi = await launch(env)
    if (aruvi.started) return { origin: aruvi.origin, dataDir: aruvi.dataDir, stop: aruvi.stop }
    if (!aruvi.exitedEarly || attempt === 3) throw new Error(`Aruvi didn't start on ${aruvi.origin}`)
  }
}

/** How to run `aruvi`: the compiled binary in `ARUVI_E2E_BINARY`, else the CLI from source. */
export const aruviCommand = (...args: Array<string>): [string, Array<string>] => {
  const binary = process.env.ARUVI_E2E_BINARY
  return binary === undefined || binary === ""
    ? ["bun", [NodePath.join(root, "apps/cli/src/main.ts"), ...args]]
    : [NodePath.resolve(root, binary), args]
}

export interface Run {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

/** A terminal with its own `aruvi` sign-in, kept in a config directory of its own. */
export const terminal = () => {
  const config = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-cli-"))
  const env = (extra: Record<string, string>) => ({ ...process.env, XDG_CONFIG_HOME: config, NO_COLOR: "1", ...extra })
  /** Runs a command to the end. `onStderr` sees what it prints to standard error as it goes. */
  const run = (args: Array<string>, options: { env?: Record<string, string>; onStderr?: (text: string) => void } = {}) =>
    new Promise<Run>((resolve, reject) => {
      const [command, commandArgs] = aruviCommand(...args)
      const child = spawn(command, commandArgs, { cwd: root, env: env(options.env ?? {}), stdio: ["ignore", "pipe", "pipe"] })
      let stdout = ""
      let stderr = ""
      child.stdout.on("data", (chunk) => (stdout += chunk))
      child.stderr.on("data", (chunk) => {
        stderr += chunk
        options.onStderr?.(stderr)
      })
      child.once("error", reject)
      child.once("close", (status) => resolve({ status, stdout: stdout.trim(), stderr: stderr.trim() }))
    })
  return {
    config,
    signInFile: NodePath.join(config, "aruvi", "config.json"),
    run,
    /** Runs a command that must succeed and returns what it printed. */
    ok: async (...args: Array<string>) => {
      const result = await run(args)
      if (result.status !== 0) throw new Error(`aruvi ${args.join(" ")} failed (${result.status}): ${result.stderr}`)
      return result.stdout
    },
    json: async <T = any>(...args: Array<string>) => {
      const result = await run([...args, "--json"])
      if (result.status !== 0) throw new Error(`aruvi ${args.join(" ")} failed (${result.status}): ${result.stderr}`)
      return JSON.parse(result.stdout) as T
    },
    /** Saves a sign-in as `aruvi login` would, from tokens a device flow gave. */
    saveSignIn: (url: string, tokens: { access_token: string; refresh_token?: string; expires_in?: number }) => {
      NodeFs.mkdirSync(NodePath.join(config, "aruvi"), { recursive: true })
      NodeFs.writeFileSync(NodePath.join(config, "aruvi", "config.json"), JSON.stringify({
        url,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? null,
        expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000
      }), { mode: 0o600 })
    },
    remove: () => NodeFs.rmSync(config, { recursive: true, force: true })
  }
}

const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString()
})

/** Asks for a device code as the Aruvi CLI does. */
export const requestDeviceCode = async (origin: string, resource = `${origin}/api/v1`) => {
  const response = await fetch(`${origin}/api/auth/device/code`, form({ client_id: "aruvi-cli", scope: "openid offline_access", resource }))
  if (!response.ok) throw new Error(`Asking for a device code failed: ${response.status} ${await response.text()}`)
  return await response.json() as { device_code: string; user_code: string; verification_uri: string; verification_uri_complete: string }
}

/** Trades an approved device code for tokens. */
export const deviceTokens = async (origin: string, deviceCode: string) => {
  const response = await fetch(`${origin}/api/auth/oauth2/token`, form({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: deviceCode,
    client_id: "aruvi-cli"
  }))
  if (!response.ok) throw new Error(`Getting tokens failed: ${response.status} ${await response.text()}`)
  return await response.json() as { access_token: string; refresh_token?: string; expires_in?: number }
}

/** Runs the whole device flow for `person`, approving the code the way the device page does. */
export const connectAgent = async (who: Person, resource?: string) => {
  const code = await requestDeviceCode(who.origin, resource)
  await who.json(`/api/auth/device?user_code=${code.user_code}`)
  const approved = await who.json("/api/auth/device/approve", { method: "POST", body: { userCode: code.user_code } })
  if (approved.status !== 200) throw new Error(`Approving the device failed: ${approved.status}`)
  return deviceTokens(who.origin, code.device_code)
}

/** A one-pixel PNG. */
export const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64"
)

/** A one-page PDF that says "Kaveri river delta". */
export const pdf = Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 50>>stream
BT /F1 18 Tf 20 50 Td (Kaveri river delta) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`)

/** Uploads a file the way the web app does. */
export const upload = (who: Person, bytes: Uint8Array, name: string, type = "application/octet-stream", fields: Record<string, string> = {}) => {
  const body = new FormData()
  body.append("file", new File([new Uint8Array(bytes)], name, { type }))
  for (const [key, value] of Object.entries(fields)) body.append(key, value)
  return who.fetch("/api/v1/items/files", { method: "POST", body })
}

/** Waits for `check` to return something, trying every 100 ms. */
export const eventually = async <T>(check: () => Promise<T | undefined>, ms = 15_000): Promise<T> => {
  const until = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value !== undefined) return value
    if (Date.now() > until) throw new Error("Timed out waiting")
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** What `promise` failed with, or a failure of its own if it succeeded. */
export const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("Expected this to fail, but it succeeded")
    },
    (error: unknown) => error instanceof Error ? error.message : String(error)
  )

/**
 * The files in a `.tar.gz`, by path. Reads ustar and PAX headers, which is
 * how Aruvi stores names outside ASCII.
 */
export const untar = (gzipped: Uint8Array) => {
  const tar = NodeZlib.gunzipSync(gzipped)
  const files = new Map<string, Buffer>()
  const text = (from: number, length: number) => tar.subarray(from, from + length).toString("utf8").replace(/\0.*$/s, "")
  let paxPath: string | undefined
  for (let offset = 0; offset + 512 <= tar.length && tar[offset] !== 0;) {
    const name = text(offset, 100)
    const prefix = text(offset + 345, 155)
    const size = Number.parseInt(text(offset + 124, 12).trim() || "0", 8)
    const type = String.fromCharCode(tar[offset + 156]!)
    const body = tar.subarray(offset + 512, offset + 512 + size)
    if (type === "x") {
      paxPath = /\d+ path=(.*)\n/.exec(body.toString("utf8"))?.[1]
    } else {
      if (type === "0" || type === "\0") files.set(paxPath ?? (prefix === "" ? name : `${prefix}/${name}`), Buffer.from(body))
      paxPath = undefined
    }
    offset += 512 + Math.ceil(size / 512) * 512
  }
  return files
}
