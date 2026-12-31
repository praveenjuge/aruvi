import { createHash } from "node:crypto"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..")

export const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version

export interface Picture {
  readonly name: string
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly md5: string
  readonly sha256: string
  readonly type: string
}

const folder = (app: "ios" | "android") => join(root, "apps", app, "store")

export const text = (app: "ios" | "android", name: string) => readFileSync(join(folder(app), `${name}.txt`), "utf8").trim()

/** One picture, or all of a folder's in the order of their names. */
export const pictures = (app: "ios" | "android", name: string): ReadonlyArray<Picture> => {
  const path = join(folder(app), name)
  const files = statSync(path).isDirectory() ? readdirSync(path).filter((file) => /\.(jpg|png)$/.test(file)).sort().map((file) => join(path, file)) : [path]
  return files.map((file) => {
    const bytes = new Uint8Array(readFileSync(file))
    const hash = (kind: string) => createHash(kind).update(bytes).digest("hex")
    return { name: file.slice(file.lastIndexOf("/") + 1), bytes, md5: hash("md5"), sha256: hash("sha256"), type: file.endsWith(".png") ? "image/png" : "image/jpeg" }
  })
}

export interface AppleListing {
  readonly bundleId: string
  readonly language: string
  readonly name: string
  readonly subtitle: string
  readonly promotionalText: string
  readonly keywords: string
  readonly supportUrl: string
  readonly marketingUrl: string
  readonly privacyPolicyUrl: string
  readonly copyright: string
  /** The folder of pictures for each kind of screen, by Apple's names for them. */
  readonly pictures: Record<Platform, Record<string, string>>
}
export type Platform = "IOS" | "MAC_OS"

export interface GoogleListing {
  readonly packageName: string
  readonly language: string
  readonly name: string
  readonly shortDescription: string
  readonly pictures: Record<string, string>
}

const read = <A>(app: "ios" | "android") => JSON.parse(readFileSync(join(folder(app), "listing.json"), "utf8")) as A
export const appleListing = () => read<AppleListing>("ios")
export const googleListing = () => read<GoogleListing>("android")
