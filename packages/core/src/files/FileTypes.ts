/** The largest file Aruvi stores, in bytes. */
export const MAX_FILE_SIZE = 50 * 1024 * 1024

export interface FileKind {
  readonly kind: "image" | "pdf"
  readonly mimeType: string
}

const startsWith = (bytes: Uint8Array, signature: ReadonlyArray<number>, offset = 0) =>
  signature.every((byte, i) => bytes[offset + i] === byte)

const ascii = (bytes: Uint8Array, start: number, end: number) => new TextDecoder("latin1").decode(bytes.subarray(start, end))

/**
 * Reads what a file really is from its first bytes, ignoring its name and
 * the type the browser claimed. Only images and PDFs are accepted.
 */
export const sniffFile = (bytes: Uint8Array): FileKind | undefined => {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { kind: "pdf", mimeType: "application/pdf" }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: "image", mimeType: "image/png" }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: "image", mimeType: "image/jpeg" }
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return { kind: "image", mimeType: "image/gif" }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return { kind: "image", mimeType: "image/webp" }
  if (ascii(bytes, 4, 8) === "ftyp") {
    const brand = ascii(bytes, 8, 12)
    if (brand === "avif" || brand === "avis") return { kind: "image", mimeType: "image/avif" }
    if (["heic", "heix", "hevc", "mif1", "msf1"].includes(brand)) return { kind: "image", mimeType: "image/heic" }
  }
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 1024)).trimStart().toLowerCase()
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return { kind: "image", mimeType: "image/svg+xml" }
  return undefined
}

export const extensionFor = (mimeType: string) =>
  ({
    "application/pdf": "pdf",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/heic": "heic",
    "image/svg+xml": "svg"
  } as Record<string, string>)[mimeType] ?? "bin"

/** A readable title from a file name or the last part of a URL. */
export const titleFromName = (name: string) => {
  const base = decodeURIComponent(name.split(/[/\\]/).pop() ?? name).replace(/\.[a-z0-9]{2,5}$/i, "")
  return base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200)
}
