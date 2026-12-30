/**
 * Which release a copy of Aruvi made with the deploy button runs, and when it
 * moves to the next. A copy gets newer versions of this file only by updating,
 * and runs it with nothing installed, so it only uses Node itself.
 */

/** The file in a copy that names the release it runs. Without it, the copy deploys its own code. */
export const PINNED = "aruvi-release.json"
/** What a release has once every test passed on Cloudflare. One without it is never picked. */
export const SOURCE = "aruvi-source.tar.gz"
/** How long a release is out before copies take it, so a bad one can be pulled first. */
export const WAIT = 3 * 24 * 60 * 60 * 1000

export interface Pinned {
  readonly version: string
  readonly sha256: string
}

/** The parts of GitHub's answer that are read. */
export interface GitHubRelease {
  readonly tag_name: string
  readonly draft: boolean
  readonly prerelease: boolean
  readonly body: string | null
  readonly assets: ReadonlyArray<{ readonly name: string; readonly created_at: string; readonly digest: string | null }>
}

const parse = (version: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number)

/** `1.2.10` is newer than `1.2.9`. Anything that isn't a plain version never is. */
export const isNewer = (one: string, other: string) => {
  const a = parse(one)
  const b = parse(other)
  if (a === undefined || b === undefined) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!
  return false
}

/** `fix(security): …` commits are listed like this in a release's notes. */
const isSecurityFix = (release: GitHubRelease) => /\*\*security:\*\*/i.test(release.body ?? "")

/** The newest release to move to: out for three days, or right away for a security fix or when asked by hand. */
export const nextRelease = (releases: ReadonlyArray<GitHubRelease>, current: string, now: number, right: "away" | "after the wait"): Pinned | undefined => {
  let next: Pinned | undefined
  for (const release of releases) {
    const source = release.assets.find((asset) => asset.name === SOURCE)
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(source?.digest ?? "")?.[1]
    if (release.draft || release.prerelease || source === undefined || sha256 === undefined) continue
    if (!isNewer(release.tag_name, next?.version ?? current)) continue
    const waited = now - Date.parse(source.created_at) >= WAIT
    if (waited || right === "away" || isSecurityFix(release)) next = { version: release.tag_name.replace(/^v/, ""), sha256 }
  }
  return next
}
