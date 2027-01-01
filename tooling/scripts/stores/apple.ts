import { createPrivateKey, sign } from "node:crypto"
import { setTimeout as sleep } from "node:timers/promises"
import { type AppleListing, appleListing, type Picture, pictures, type Platform, text, version } from "./listing.ts"

/**
 * Sends one platform's uploaded build to Apple's review, with the texts and pictures from `apps/ios/store`:
 * `node tooling/scripts/stores/apple.ts <IOS|MAC_OS>`. Once Apple approves it, it goes out by itself.
 * Running it again carries on where it stopped. With `uploaded` at the end it only says yes or no: a build can't be uploaded twice.
 * With `state` it only says where each version stands.
 */
interface Thing {
  readonly id: string
  readonly type: string
  readonly attributes: Record<string, any>
  readonly relationships?: Record<string, { readonly data?: { readonly id: string } | null }>
}
export type Call = (method: string, path: string, body?: unknown) => Promise<any>

const bearer = (issuer: string, keyId: string, key: string) => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const now = Math.floor(Date.now() / 1000)
  const head = `${part({ alg: "ES256", kid: keyId, typ: "JWT" })}.${part({ iss: issuer, iat: now, exp: now + 15 * 60, aud: "appstoreconnect-v1" })}`
  return `${head}.${sign("sha256", Buffer.from(head), { key: createPrivateKey(key), dsaEncoding: "ieee-p1363" }).toString("base64url")}`
}

const appStoreConnect = (issuer: string, keyId: string, key: string): Call => async (method, path, body) => {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer(issuer, keyId, key)}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    if (response.ok) return response.status === 204 ? undefined : response.json()
    // Only a question is safe to ask twice: a change may have gone through before the answer got lost.
    if (attempt < 5 && (response.status === 429 || (method === "GET" && response.status >= 500))) {
      await sleep(attempt * 10_000)
      continue
    }
    throw new Error(`Apple answered ${response.status} to ${method} ${path.split("?")[0]}: ${await response.text()}`)
  }
}

/** Not out yet, and still ours to change. */
const EDITABLE = ["PREPARE_FOR_SUBMISSION", "READY_FOR_REVIEW", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY"]
/** With Apple, or waiting to go out. A newer version has to take its place. */
const SENT = ["WAITING_FOR_REVIEW", "IN_REVIEW", "PENDING_APPLE_RELEASE", "PENDING_DEVELOPER_RELEASE", "PROCESSING_FOR_DISTRIBUTION"]
const CANCELLABLE = ["WAITING_FOR_REVIEW", "IN_REVIEW"]

export interface Sending {
  readonly platform: Platform
  readonly version: string
  readonly build: string
  readonly listing: AppleListing
  readonly description: string
  readonly whatsNew: string
  readonly pictures: (folder: string) => ReadonlyArray<Picture>
  readonly call: Call
  readonly upload: (url: string, init: RequestInit) => Promise<void>
  /** Waits a little between two looks at something Apple is still working on. */
  readonly wait: () => Promise<void>
}

const until = async <A>(what: string, wait: () => Promise<void>, look: () => Promise<A | undefined>): Promise<A> => {
  for (let i = 0; i < 90; i++) {
    const found = await look()
    if (found !== undefined) return found
    await wait()
  }
  throw new Error(`Apple took too long: ${what}.`)
}

export const send = async ({ platform, version, build, listing, description, whatsNew, pictures, call, upload, wait }: Sending): Promise<string> => {
  const list = async (path: string) => (await call("GET", path)).data as ReadonlyArray<Thing>
  const patch = (type: string, id: string, attributes: object) => call("PATCH", `/v1/${type}/${id}`, { data: { type, id, attributes } })
  const make = async (type: string, attributes: object, relationships: Record<string, readonly [string, string]>) =>
    (await call("POST", `/v1/${type}`, {
      data: { type, attributes, relationships: Object.fromEntries(Object.entries(relationships).map(([name, [type, id]]) => [name, { data: { type, id } }])) }
    })).data as Thing

  const [app] = await list(`/v1/apps?filter[bundleId]=${listing.bundleId}`)
  if (app === undefined) throw new Error(`App Store Connect has no app ${listing.bundleId}.`)
  const readVersions = () => list(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=${platform}&limit=20`)
  const state = (one: Thing) => (one.attributes.appVersionState ?? one.attributes.appStoreState) as string
  const isOut = (one: Thing) => !EDITABLE.includes(state(one)) && !SENT.includes(state(one))

  let versions = await readVersions()
  const same = versions.find((one) => one.attributes.versionString === version)
  if (same !== undefined && !EDITABLE.includes(state(same))) return `${platform} ${version} is already there: ${state(same)}.`

  const sent = versions.find((one) => SENT.includes(state(one)))
  if (sent !== undefined && CANCELLABLE.includes(state(sent))) {
    for (const submission of await list(`/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=${platform}&filter[state]=WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES`)) {
      await patch("reviewSubmissions", submission.id, { canceled: true })
    }
    versions = await until("the older version is still with its reviewers", wait, async () => {
      const now = await readVersions()
      return now.some((one) => one.id === sent.id && EDITABLE.includes(state(one))) ? now : undefined
    })
  } else if (sent !== undefined) {
    throw new Error(`${sent.attributes.versionString} is approved and about to go out. Run this again once it has.`)
  }

  const draft = versions.find((one) => EDITABLE.includes(state(one)))
  const about = { versionString: version, copyright: listing.copyright, releaseType: "AFTER_APPROVAL" }
  if (draft !== undefined) await patch("appStoreVersions", draft.id, about)
  const mine = draft ?? await make("appStoreVersions", { ...about, platform }, { app: ["apps", app.id] })
  const last = versions.find(isOut)

  const localizations = await list(`/v1/appStoreVersions/${mine.id}/appStoreVersionLocalizations`)
  const texts = {
    description,
    keywords: listing.keywords,
    promotionalText: listing.promotionalText,
    supportUrl: listing.supportUrl,
    marketingUrl: listing.marketingUrl,
    // Apple refuses this for an app's first version.
    ...(last === undefined ? {} : { whatsNew })
  }
  const found = localizations.find((one) => one.attributes.locale === listing.language)
  const localization = found ?? await make("appStoreVersionLocalizations", { ...texts, locale: listing.language }, { appStoreVersion: ["appStoreVersions", mine.id] })
  if (found !== undefined) await patch("appStoreVersionLocalizations", found.id, texts)

  for (const info of await list(`/v1/apps/${app.id}/appInfos`)) {
    if (!EDITABLE.includes(info.attributes.state ?? info.attributes.appStoreState)) continue
    const names = (await list(`/v1/appInfos/${info.id}/appInfoLocalizations`)).find((one) => one.attributes.locale === listing.language)
    const { name, subtitle, privacyPolicyUrl } = listing
    if (names !== undefined) await patch("appInfoLocalizations", names.id, { name, subtitle, privacyPolicyUrl })
  }

  const sets = await list(`/v1/appStoreVersionLocalizations/${localization.id}/appScreenshotSets`)
  for (const [screen, folder] of Object.entries(listing.pictures[platform])) {
    const wanted = pictures(folder)
    const set = sets.find((one) => one.attributes.screenshotDisplayType === screen) ??
      await make("appScreenshotSets", { screenshotDisplayType: screen }, { appStoreVersionLocalization: ["appStoreVersionLocalizations", localization.id] })
    const there = await list(`/v1/appScreenshotSets/${set.id}/appScreenshots`)
    if (there.length === wanted.length && there.every((one, i) => one.attributes.sourceFileChecksum === wanted[i]!.md5)) continue
    for (const old of there) await call("DELETE", `/v1/appScreenshots/${old.id}`)
    for (const picture of wanted) {
      const place = await make("appScreenshots", { fileName: picture.name, fileSize: picture.bytes.length }, { appScreenshotSet: ["appScreenshotSets", set.id] })
      for (const part of place.attributes.uploadOperations) {
        await upload(part.url, {
          method: part.method,
          headers: Object.fromEntries(part.requestHeaders.map((header: { name: string; value: string }) => [header.name, header.value])),
          body: picture.bytes.slice(part.offset, part.offset + part.length)
        })
      }
      await patch("appScreenshots", place.id, { uploaded: true, sourceFileChecksum: picture.md5 })
      await until(`${picture.name} is still being read`, wait, async () => {
        const { state, errors } = (await call("GET", `/v1/appScreenshots/${place.id}`)).data.attributes.assetDeliveryState
        if (state === "FAILED") throw new Error(`Apple refused ${picture.name}: ${JSON.stringify(errors)}`)
        return state === "COMPLETE" ? true : undefined
      })
    }
  }

  // The reviewers' sign-in and our contact details are only in App Store Connect, so they come from the version before.
  const review = async (id: string) => (await call("GET", `/v1/appStoreVersions/${id}/appStoreReviewDetail`))?.data as Thing | null | undefined
  if (last !== undefined && draft === undefined && !(await review(mine.id))) {
    const before = await review(last.id)
    if (before) await make("appStoreReviewDetails", before.attributes, { appStoreVersion: ["appStoreVersions", mine.id] })
  }

  const ready = await until(`build ${build} isn't ready`, wait, async () => {
    const [one] = await list(buildsPath(app.id, platform, version, build))
    if (one !== undefined && ["FAILED", "INVALID"].includes(one.attributes.processingState)) throw new Error(`Apple refused build ${build}. Its email says why.`)
    return one?.attributes.processingState === "VALID" ? one : undefined
  })
  await call("PATCH", `/v1/appStoreVersions/${mine.id}/relationships/build`, { data: { type: "builds", id: ready.id } })

  const [open] = await list(`/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=${platform}&filter[state]=READY_FOR_REVIEW`)
  const submission = open ?? await make("reviewSubmissions", { platform }, { app: ["apps", app.id] })
  const items = await list(`/v1/reviewSubmissions/${submission.id}/items`)
  if (items.length === 0) await make("reviewSubmissionItems", {}, { reviewSubmission: ["reviewSubmissions", submission.id], appStoreVersion: ["appStoreVersions", mine.id] })
  await patch("reviewSubmissions", submission.id, { submitted: true })
  return `${platform} ${version} (${build}) is with Apple's reviewers. It goes out by itself once they approve it.`
}

const buildsPath = (app: string, platform: Platform, version: string, build: string) =>
  `/v1/builds?filter[app]=${app}&filter[version]=${build}&filter[preReleaseVersion.platform]=${platform}&filter[preReleaseVersion.version]=${version}`

/** Apple wants each build's number to be higher than the last. generate.sh counts the same way. */
export const buildNumber = (version: string) => String(version.split(".").reduce((number, part) => number * 100 + Number(part), 0))

if (import.meta.main) {
  const platform = process.argv[2]
  const { APPLE_ISSUER_ID: issuer, APPLE_KEY_ID: keyId, APPLE_KEY: key } = process.env
  if (platform !== "IOS" && platform !== "MAC_OS") throw new Error("Say which one: IOS or MAC_OS.")
  if (!issuer || !keyId || !key) throw new Error("APPLE_ISSUER_ID, APPLE_KEY_ID and APPLE_KEY say who is asking.")
  const call = appStoreConnect(issuer, keyId, key)
  const listing = appleListing()
  const build = buildNumber(version)
  if (process.argv[3] === "state") {
    const [app] = (await call("GET", `/v1/apps?filter[bundleId]=${listing.bundleId}`)).data
    const versions = (await call("GET", `/v1/apps/${app.id}/appStoreVersions?filter[platform]=${platform}&limit=5`)).data as ReadonlyArray<Thing>
    for (const { attributes } of versions) console.log(`${platform} ${attributes.versionString}: ${attributes.appVersionState}`)
    process.exit()
  }
  if (process.argv[3] === "uploaded") {
    const [app] = (await call("GET", `/v1/apps?filter[bundleId]=${listing.bundleId}`)).data
    console.log((await call("GET", buildsPath(app.id, platform, version, build))).data.length > 0 ? "yes" : "no")
    process.exit()
  }
  console.log(await send({
    platform,
    version,
    build,
    listing,
    description: text("ios", "description"),
    whatsNew: text("ios", "whats-new"),
    pictures: (folder) => pictures("ios", folder),
    call,
    upload: async (url, init) => {
      const response = await fetch(url, init)
      if (!response.ok) throw new Error(`Apple didn't take a picture (${response.status}).`)
    },
    wait: () => sleep(30_000)
  }))
}
