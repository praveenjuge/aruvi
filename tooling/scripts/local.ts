import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

/** The admin of an Aruvi that runs on this machine, unless `ADMIN_EMAIL` names another, and the password scripts give everyone. */
export const localAdminEmail = "admin@aruvi.test"
export const localPassword = "a-local-password"

export interface LocalOptions {
  readonly port: number | string
  readonly dataDir: string
  readonly webDir?: string
  readonly source?: string
  readonly adminEmail?: string
  readonly emailFrom?: string
  readonly bundle?: string
}

const wranglerIn = (root: string) => join(root, "node_modules/wrangler/bin/wrangler.js")

/** Vitest calls this before the Worker's tests: the Worker serves the web build, so there has to be one. */
export const setup = () => {
  const web = join(import.meta.dirname, "../../apps/web")
  if (!existsSync(join(web, "dist/index.html"))) execFileSync("node", [join(web, "scripts/build.ts")], { stdio: "inherit" })
}

/**
 * Bundles the Worker into `dir` once. Bundling takes over a gigabyte of memory
 * for a moment, which adds up when tests start a few at a time.
 */
export const bundleWorker = (root: string, dir: string) => {
  const { status } = spawnSync("node", [wranglerIn(root), "deploy", "--dry-run", "--outdir", dir], { cwd: root, stdio: ["ignore", "ignore", "inherit"] })
  if (status !== 0) throw new Error("Couldn't bundle the Worker.")
  // Wrangler would read the source map each time too.
  const file = join(dir, "index.js")
  rmSync(`${file}.map`, { force: true })
  writeFileSync(file, readFileSync(file, "utf8").replace(/^\/\/# sourceMappingURL=.*$/m, ""))
  return file
}

export const localAruvi = (root: string, { port, dataDir, webDir, source, bundle, adminEmail = localAdminEmail, emailFrom = "aruvi@aruvi.test" }: LocalOptions) => {
  const args = [
    wranglerIn(root), "dev", ...(bundle === undefined ? [] : [bundle, "--no-bundle"]), "--config", "wrangler.jsonc", "--local",
    "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0", "--persist-to", dataDir,
    "--show-interactive-dev-session=false", "--log-level", "warn",
    "--var", `ADMIN_EMAIL:${adminEmail}`, "--var", `EMAIL_FROM:${emailFrom}`,
    ...(source === undefined ? [] : ["--var", `ARUVI_SOURCE:${source}`]),
    ...(webDir === undefined ? [] : ["--assets", webDir])
  ]
  // Wrangler would also record every step of every request, which a slow machine can't keep up with.
  const env = { ...process.env, X_LOCAL_OBSERVABILITY: "false", WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" }
  return ["node", args, { cwd: root, env }] as const
}

interface SentEmail {
  readonly messageId: string
  readonly to: ReadonlyArray<string>
  readonly sentAt: string
}

/** The newest link Aruvi emailed someone since `since`. Emails never leave this machine: Cloudflare's local runtime keeps them, and lists them here. */
export const emailedLink = async (origin: string, email: string, since = 0) => {
  const sending = `${origin}/cdn-cgi/explorer/api/local/email/sending`
  for (let tries = 0; tries < 100; tries++) {
    const { result } = await (await fetch(`${sending}?per_page=100`)).json() as { result: ReadonlyArray<SentEmail> }
    const [mail] = result.filter(({ to, sentAt }) => to.includes(email) && Date.parse(sentAt) >= since).toSorted((a, b) => b.sentAt.localeCompare(a.sentAt))
    const text = mail === undefined ? "" : JSON.stringify(await (await fetch(`${sending}?email_id=${encodeURIComponent(mail.messageId)}`)).json())
    const link = /https?:\/\/[^\s"\\]+\/password\?token=[\w-]+/.exec(text)?.[0]
    if (link !== undefined) return link
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Aruvi sent no email to ${email}.`)
}

export const createAccount = async (origin: string, email: string, password: string, headers: Record<string, string> = {}) => {
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${origin}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin, ...headers }, body: JSON.stringify(body) })
    if (!response.ok) throw new Error(`${path} for ${email} failed: ${response.status} ${await response.text()}`)
  }
  const since = Date.now()
  await post("/register", { email })
  const token = new URL(await emailedLink(origin, email, since)).searchParams.get("token")
  await post("/join", { token, newPassword: password })
}
