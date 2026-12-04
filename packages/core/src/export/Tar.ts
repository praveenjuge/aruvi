/**
 * A streaming tar writer, so an export of any size is sent without holding it
 * in memory. Paths that don't fit the classic header go in a PAX record,
 * which every current tar reader understands.
 */
const encoder = new TextEncoder()
const block = 512

const octal = (value: number, width: number) => value.toString(8).padStart(width - 1, "0") + "\0"

const header = (name: string, size: number, mtime: number, type: "0" | "5" | "x") => {
  const bytes = new Uint8Array(block)
  const write = (text: string, offset: number, width: number) => bytes.set(encoder.encode(text).subarray(0, width), offset)
  write(name, 0, 100)
  write(octal(type === "5" ? 0o755 : 0o644, 8), 100, 8)
  write(octal(0, 8), 108, 8)
  write(octal(0, 8), 116, 8)
  write(octal(size, 12), 124, 12)
  write(octal(Math.floor(mtime / 1000), 12), 136, 12)
  write("        ", 148, 8)
  write(type, 156, 1)
  write("ustar\u000000", 257, 8)
  let sum = 0
  for (const byte of bytes) sum += byte
  write(octal(sum, 7) + " ", 148, 8)
  return bytes
}

const padding = (size: number) => new Uint8Array((block - (size % block)) % block)

const paxRecord = (key: string, value: string) => {
  const body = ` ${key}=${value}\n`
  const size = encoder.encode(body).length
  // The length counts its own digits, which can carry it over to one more digit.
  let length = size + String(size).length
  if (size + String(length).length !== length) length = size + String(length).length
  return `${length}${body}`
}

/** The header blocks for one entry, with a PAX record when the path needs one. */
const headers = (path: string, size: number, mtime: number, type: "0" | "5") => {
  const simple = /^[\x20-\x7e]*$/.test(path) && path.length <= 100
  if (simple) return [header(path, size, mtime, type)]
  const pax = encoder.encode(paxRecord("path", path))
  return [header("PaxHeader", pax.length, mtime, "x"), pax, padding(pax.length), header(path.slice(0, 100), size, mtime, type)]
}

export interface TarEntry {
  readonly path: string
  readonly mtime: number
  /** Text or bytes for small entries, a Blob for files streamed from storage. */
  readonly body: string | Uint8Array | Blob
  /** A Blob's length as stored, since a remote Blob may not know it up front. */
  readonly size?: number
}

/** A gzipped tar of the entries, read lazily one entry at a time. */
export const tarGzip = (entries: AsyncIterable<TarEntry>): ReadableStream<Uint8Array> => {
  const iterator = entries[Symbol.asyncIterator]()
  let pending: Array<Uint8Array> = []
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let finished = false
  const tar = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (pending.length > 0) return controller.enqueue(pending.shift()!)
      if (reader !== undefined) {
        const chunk = await reader.read()
        if (!chunk.done) return controller.enqueue(chunk.value)
        reader = undefined
        if (pending.length > 0) return controller.enqueue(pending.shift()!)
      }
      if (finished) return controller.close()
      const next = await iterator.next()
      if (next.done) {
        finished = true
        // Two empty blocks end the archive.
        return controller.enqueue(new Uint8Array(block * 2))
      }
      const { path, mtime, body } = next.value
      if (body instanceof Blob) {
        const size = next.value.size ?? body.size
        pending = headers(path, size, mtime, "0")
        reader = body.stream().getReader()
        const after = padding(size)
        const original = reader
        // Padding follows the file's bytes, once its stream ends.
        reader = new ReadableStream<Uint8Array>({
          async pull(inner) {
            const chunk = await original.read()
            if (chunk.done) {
              if (after.length > 0) inner.enqueue(after)
              inner.close()
            } else inner.enqueue(chunk.value)
          }
        }).getReader()
      } else {
        const bytes = typeof body === "string" ? encoder.encode(body) : body
        pending = [...headers(path, bytes.length, mtime, "0"), bytes, padding(bytes.length)]
      }
      controller.enqueue(pending.shift()!)
    },
    async cancel() {
      await reader?.cancel()
      await iterator.return?.()
    }
  })
  return tar.pipeThrough(new CompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
}
