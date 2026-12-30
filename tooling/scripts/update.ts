import { cp, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fetchRelease } from "./deploy.ts"
import { type GitHubRelease, nextRelease, type Pinned, PINNED } from "./releases.ts"

/**
 * Moves a copy of Aruvi to the next release by naming it in `aruvi-release.json`,
 * and takes that release's own scripts, so a copy never stays on old ones.
 * A copy's `update.yml` (`packages/core/src/ops/UpdateWorkflow.ts`) runs this every
 * day and commits what changed, which starts Cloudflare's build. `--now` skips the three-day wait.
 */
const root = join(import.meta.dirname, "../..")
const readJson = async <A>(file: string) => JSON.parse(await readFile(join(root, file), "utf8")) as A

const own = await readJson<{ readonly version: string }>("package.json")
const pinned = await readJson<Pinned>(PINNED).catch(() => undefined)

// GitHub's machines share addresses, and each address gets few answers an hour unless it says who's asking.
const token = process.env["GH_TOKEN"]
const response = await fetch("https://api.github.com/repos/praveenjuge/aruvi/releases?per_page=30", {
  headers: { accept: "application/vnd.github+json", "user-agent": "Aruvi", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) }
})
if (!response.ok) throw new Error(`GitHub answered with ${response.status}. The next run tries again.`)
const next = nextRelease(await response.json() as ReadonlyArray<GitHubRelease>, pinned?.version ?? own.version, Date.now(), process.argv.includes("--now") ? "away" : "after the wait")
if (next === undefined) console.log(`Aruvi ${pinned?.version ?? own.version} is up to date.`)
else {
  const release = await fetchRelease(next)
  await cp(join(release, "tooling/scripts"), join(root, "tooling/scripts"), { recursive: true })
  await writeFile(join(root, PINNED), `${JSON.stringify(next, null, 2)}\n`)
  console.log(`Moving to Aruvi ${next.version}.`)
}
