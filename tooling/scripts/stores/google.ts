import { readFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { type GoogleListing, googleListing, type Picture, pictures, text, version } from "./listing.ts"

/**
 * Puts the Android app on Google Play, with the texts and pictures from `apps/android/store`:
 * `node tooling/scripts/stores/google.ts <track> <file.aab>`. The track is `production` for everyone, or `alpha` for the closed test.
 * Nothing changes on Google Play until the last step, which takes all of it or nothing. With `try` at the end Google only says if it would take it.
 */
export type Call = (method: string, path: string, body?: { readonly json: unknown } | { readonly bytes: Uint8Array<ArrayBuffer>; readonly type: string }) => Promise<any>

export interface Putting {
  readonly track: string
  readonly version: string
  readonly versionCode: number
  readonly onlyTry?: boolean
  readonly listing: GoogleListing
  readonly description: string
  readonly whatsNew: string
  readonly bundle: () => Uint8Array<ArrayBuffer>
  readonly pictures: (name: string) => ReadonlyArray<Picture>
  readonly call: Call
}

export const put = async ({ track, version, versionCode, onlyTry = false, listing, description, whatsNew, bundle, pictures, call }: Putting): Promise<string> => {
  const app = `/androidpublisher/v3/applications/${listing.packageName}`
  const { language } = listing
  const edit = `${app}/edits/${(await call("POST", `${app}/edits`, { json: {} })).id}`

  const there = ((await call("GET", `${edit}/tracks/${track}`)).releases ?? []) as ReadonlyArray<{ versionCodes?: ReadonlyArray<string>; status: string }>
  if (!onlyTry && there.some((release) => release.status === "completed" && release.versionCodes?.includes(String(versionCode)))) return `Android ${version} is already on ${track}.`

  // A build that got there before a later step failed can't be sent again.
  const bundles = ((await call("GET", `${edit}/bundles`)).bundles ?? []) as ReadonlyArray<{ versionCode: number }>
  if (!bundles.some((one) => one.versionCode === versionCode)) await call("POST", `/upload${edit}/bundles?uploadType=media`, { bytes: bundle(), type: "application/octet-stream" })

  await call("PUT", `${edit}/listings/${language}`, { json: { language, title: listing.name, shortDescription: listing.shortDescription, fullDescription: description } })
  for (const [kind, name] of Object.entries(listing.pictures)) {
    const wanted = pictures(name)
    const images = ((await call("GET", `${edit}/listings/${language}/${kind}`)).images ?? []) as ReadonlyArray<{ sha256: string }>
    if (images.length === wanted.length && images.every((one, i) => one.sha256 === wanted[i]!.sha256)) continue
    await call("DELETE", `${edit}/listings/${language}/${kind}`)
    for (const picture of wanted) await call("POST", `/upload${edit}/listings/${language}/${kind}?uploadType=media`, { bytes: picture.bytes, type: picture.type })
  }
  await call("PUT", `${edit}/tracks/${track}`, {
    json: { track, releases: [{ name: version, versionCodes: [String(versionCode)], status: "completed", releaseNotes: [{ language, text: whatsNew }] }] }
  })
  if (onlyTry) {
    await call("POST", `${edit}:validate`)
    await call("DELETE", edit)
    return `Google would take Android ${version} (${versionCode}) on ${track}.`
  }
  await call("POST", `${edit}:commit`)
  return `Android ${version} (${versionCode}) is on its way to ${track}. Google may review it first.`
}

/** Google is down for a moment now and then. */
export class Unavailable extends Error {}

/** Starts over from the beginning: nothing counts before the commit, and if that one went through, the version is found there. */
export const untilItTakes = async (wait: () => Promise<void>, send: () => Promise<string>): Promise<string> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send()
    } catch (error) {
      if (!(error instanceof Unavailable) || attempt === 5) throw error
      await wait()
    }
  }
}

/** `build.gradle.kts` counts the same way. */
export const versionCode = (version: string) => version.split(".").reduce((code, part) => code * 1000 + Number(part), 0)

const googlePlay = (token: string): Call => async (method, path, body) => {
  const sent = body === undefined ? {} : "json" in body ? { body: JSON.stringify(body.json), type: "application/json" } : { body: body.bytes, type: body.type }
  const response = await fetch(`https://androidpublisher.googleapis.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...("type" in sent ? { "content-type": sent.type } : {}) },
    ...("body" in sent ? { body: sent.body } : {})
  })
  if (!response.ok) {
    const Problem = response.status === 429 || response.status >= 500 ? Unavailable : Error
    throw new Problem(`Google answered ${response.status} to ${method} ${path.split("?")[0]}: ${await response.text()}`)
  }
  const answer = await response.text()
  return answer === "" ? {} : JSON.parse(answer)
}

/** Google trusts the release workflow by GitHub's word for it, so there's no key to keep. */
const signIn = async () => {
  const { GOOGLE_PROVIDER: provider, GOOGLE_ACCOUNT: account, ACTIONS_ID_TOKEN_REQUEST_URL: ask, ACTIONS_ID_TOKEN_REQUEST_TOKEN: right } = process.env
  if (!provider || !account || !ask || !right) throw new Error("GOOGLE_PROVIDER and GOOGLE_ACCOUNT say who to be, and this only works in a workflow that may ask for an id-token.")
  const get = async (who: string, url: string, token: string | undefined, json?: object) => {
    const response = await fetch(url, {
      method: json === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
      ...(json === undefined ? {} : { body: JSON.stringify(json) })
    })
    if (!response.ok) throw new Error(`${who} didn't let this workflow in (${response.status}).`)
    return await response.json() as Record<string, string>
  }
  const proof = await get("GitHub", `${ask}&audience=${encodeURIComponent(`https://iam.googleapis.com/${provider}`)}`, right)
  const swapped = await get("Google", "https://sts.googleapis.com/v1/token", undefined, {
    audience: `//iam.googleapis.com/${provider}`,
    grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
    requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
    scope: "https://www.googleapis.com/auth/cloud-platform",
    subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
    subjectToken: proof.value
  })
  const token = await get("Google", `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`, swapped.access_token, {
    scope: ["https://www.googleapis.com/auth/androidpublisher"]
  })
  return token.accessToken!
}

if (import.meta.main) {
  const [track, file, how] = process.argv.slice(2)
  if (!track || !file) throw new Error("Say which track and which .aab file.")
  const call = googlePlay(await signIn())
  console.log(await untilItTakes(() => sleep(60_000), () => put({
    track,
    version,
    versionCode: versionCode(version),
    onlyTry: how === "try",
    listing: googleListing(),
    description: text("android", "description"),
    whatsNew: text("android", "whats-new"),
    bundle: () => new Uint8Array(readFileSync(file)),
    pictures: (name) => pictures("android", name),
    call
  })))
}
