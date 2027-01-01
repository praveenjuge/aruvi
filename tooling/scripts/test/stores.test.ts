import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import * as Apple from "../stores/apple.ts"
import * as Google from "../stores/google.ts"
import { appleListing, googleListing, pictures, text } from "../stores/listing.ts"

const root = join(import.meta.dirname, "../../..")
const bytes = (value: string) => Buffer.byteLength(value)

describe("what the stores get", () => {
  it("fits the room each store gives it", () => {
    const apple = appleListing()
    const google = googleListing()
    const sizes: ReadonlyArray<readonly [string, number, number]> = [
      ["Apple's name", apple.name.length, 30],
      ["Apple's subtitle", apple.subtitle.length, 30],
      ["Apple's promotional text", apple.promotionalText.length, 170],
      ["Apple's keywords", bytes(apple.keywords), 100],
      ["Apple's description", text("ios", "description").length, 4000],
      ["Apple's what's new", text("ios", "whats-new").length, 4000],
      ["Apple's review notes", bytes(text("ios", "review-notes")), 4000],
      ["Google's name", google.name.length, 30],
      ["Google's short description", google.shortDescription.length, 80],
      ["Google's description", text("android", "description").length, 4000],
      ["Google's what's new", text("android", "whats-new").length, 500]
    ]
    expect(sizes.filter(([, size, room]) => size === 0 || size > room)).toEqual([])
  })

  it("has the pictures it names, as many as each store takes", () => {
    for (const folders of Object.values(appleListing().pictures)) {
      for (const folder of Object.values(folders)) expect(pictures("ios", folder).length, folder).toSatisfy((many: number) => many >= 1 && many <= 10)
    }
    for (const [kind, name] of Object.entries(googleListing().pictures)) {
      const many = pictures("android", name).length
      expect(many, kind).toSatisfy(() => kind.endsWith("Screenshots") ? many >= 2 && many <= 8 : many === 1)
    }
  })

  it("asks for a build by the number the app was given", () => {
    expect(readFileSync(join(root, "apps/ios/generate.sh"), "utf8")).toContain("$1 * 10000 + $2 * 100 + $3")
    expect(Apple.buildNumber("1.12.3")).toBe("11203")
    expect(readFileSync(join(root, "apps/android/app/build.gradle.kts"), "utf8")).toContain("code * 1000 + part.toInt()")
    expect(Google.versionCode("1.12.3")).toBe(1012003)
  })
})

/** As much of App Store Connect as a release touches. */
const appStore = (versions: Array<{ id: string; version: string; state: string }>) => {
  const did: Array<string> = []
  const version = (one: (typeof versions)[number]) => ({ id: one.id, type: "appStoreVersions", attributes: { versionString: one.version, appVersionState: one.state } })
  const call: Apple.Call = async (method, path, body: any) => {
    const [place] = path.split("?") as [string]
    if (method !== "GET") did.push(`${method} ${place}`)
    if (method === "POST") {
      const { type, attributes } = body.data
      if (type === "appStoreVersions") versions.push({ id: "made", version: attributes.versionString, state: "PREPARE_FOR_SUBMISSION" })
      return { data: { id: "made", type, attributes: { ...attributes, uploadOperations: [] } } }
    }
    if (method === "PATCH") {
      if (body.data.attributes?.canceled === true) for (const one of versions) if (one.state === "WAITING_FOR_REVIEW") one.state = "DEVELOPER_REJECTED"
      if (place.startsWith("/v1/appStoreVersions/") && body.data.attributes) versions.find((one) => place.endsWith(one.id))!.version = body.data.attributes.versionString
      return undefined
    }
    if (place === "/v1/apps") return { data: [{ id: "app", type: "apps", attributes: {} }] }
    if (place.endsWith("/appStoreVersions")) return { data: versions.map(version) }
    if (place.endsWith("/appStoreReviewDetail")) return { data: place.includes("/made/") ? null : { id: "review", type: "appStoreReviewDetails", attributes: { demoAccountRequired: true } } }
    if (place === "/v1/builds") return { data: [{ id: "build", type: "builds", attributes: { processingState: "VALID" } }] }
    if (place.startsWith("/v1/appScreenshots/")) return { data: { attributes: { assetDeliveryState: { state: "COMPLETE" } } } }
    if (place === "/v1/reviewSubmissions" && path.includes("WAITING_FOR_REVIEW") && versions.some((one) => one.state === "WAITING_FOR_REVIEW")) return { data: [{ id: "older", type: "reviewSubmissions", attributes: {} }] }
    return { data: [] }
  }
  const send = (version: string) =>
    Apple.send({
      platform: "MAC_OS", version, build: "1", listing: appleListing(), description: "It keeps things.", whatsNew: "Better.",
      pictures: (folder) => pictures("ios", folder), call, upload: async () => {}, wait: async () => {}
    })
  return { did, versions, send }
}

describe("a release for the App Store", () => {
  it("makes a version, carries the reviewers' sign-in over and sends it last", async () => {
    const store = appStore([{ id: "old", version: "0.4.3", state: "READY_FOR_DISTRIBUTION" }])
    await store.send("0.4.4")
    expect(store.did[0]).toBe("POST /v1/appStoreVersions")
    expect(store.did).toContain("POST /v1/appStoreReviewDetails")
    expect(store.did).toContain("PATCH /v1/appStoreVersions/made/relationships/build")
    expect(store.did.at(-1)).toBe("PATCH /v1/reviewSubmissions/made")
  })

  it("does nothing when that version is there", async () => {
    const store = appStore([{ id: "old", version: "0.4.4", state: "IN_REVIEW" }])
    await store.send("0.4.4")
    expect(store.did).toEqual([])
  })

  it("takes the place of a version still in review", async () => {
    const store = appStore([{ id: "waiting", version: "0.4.4", state: "WAITING_FOR_REVIEW" }])
    await store.send("0.4.5")
    expect(store.did[0]).toBe("PATCH /v1/reviewSubmissions/older")
    expect(store.did).not.toContain("POST /v1/appStoreVersions")
    expect(store.versions).toMatchObject([{ id: "waiting", version: "0.4.5" }])
  })

  it("never touches one that's approved and going out", async () => {
    const store = appStore([{ id: "going", version: "0.4.4", state: "PENDING_APPLE_RELEASE" }])
    await expect(store.send("0.4.5")).rejects.toThrow("about to go out")
    expect(store.did).toEqual([])
  })
})

describe("a release for Google Play", () => {
  const put = async (there: { bundles?: ReadonlyArray<number>; releases?: ReadonlyArray<object> }, onlyTry = false) => {
    const did: Array<string> = []
    const call: Google.Call = async (method, path) => {
      const place = path.replace(/^.*\/edits\/edit/, "").split("?")[0]!
      if (method !== "GET") did.push(`${method} ${path.startsWith("/upload") ? "file " : ""}${place}`)
      if (path.endsWith("/edits")) return { id: "edit" }
      if (place === "/bundles") return { bundles: there.bundles?.map((versionCode) => ({ versionCode })) }
      if (place.startsWith("/tracks/")) return { releases: there.releases }
      return {}
    }
    await Google.put({
      track: "alpha", version: "0.4.4", versionCode: 4004, onlyTry, listing: googleListing(), description: "It keeps things.", whatsNew: "Better.",
      bundle: () => new Uint8Array(1), pictures: (name) => pictures("android", name), call
    })
    return did
  }

  it("sends everything in one go that counts only at the end", async () => {
    const did = await put({})
    expect(did[1]).toBe("POST file /bundles")
    expect(did).toContain("PUT /tracks/alpha")
    expect(did.at(-1)).toBe("POST :commit")
  })

  it("doesn't send a build again, or a version that's already out", async () => {
    expect(await put({ bundles: [4004] })).not.toContain("POST file /bundles")
    expect(await put({ releases: [{ status: "completed", versionCodes: ["4004"] }] })).toHaveLength(1)
  })

  it("changes nothing when it only asks", async () => {
    const did = await put({ bundles: [4004], releases: [{ status: "completed", versionCodes: ["4004"] }] }, true)
    expect(did).not.toContain("POST :commit")
    expect(did.slice(-2)).toEqual(["POST :validate", "DELETE "])
  })

  it("starts over when Google is down for a moment, and only then", async () => {
    let asked = 0
    const send = (problem: Error) => Google.untilItTakes(async () => {}, async () => {
      if (++asked === 1) throw problem
      return "sent"
    })
    expect(await send(new Google.Unavailable("503"))).toBe("sent")
    asked = 0
    await expect(send(new Error("403"))).rejects.toThrow("403")
    expect(asked).toBe(1)
  })
})
