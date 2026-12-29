/** On the library's answer to someone who may see a file: where it is in the bucket. It never leaves the Worker. */
export const FILE_KEY = "x-aruvi-file"

/**
 * Sends a file from the bucket when the library says yes. The library is one
 * object that every request goes through, so a file's bytes stay out of it.
 * A browser can ask for a part, such as while jumping through a long PDF, or
 * whether the copy it has is still good.
 */
export const serveFile = async (request: Request, answer: Response, files: R2Bucket) => {
  const key = answer.headers.get(FILE_KEY)
  if (key === null) return answer
  const headers = new Headers(answer.headers)
  headers.delete(FILE_KEY)
  headers.delete("content-length")
  // Page snapshots are kept gzipped, and a part of that is no use to a browser.
  const zipped = key.endsWith(".gz")
  const outside = () => new Response("That part isn't in the file.", { status: 416 })
  const file = await files.get(key, { onlyIf: request.headers, ...zipped ? {} : { range: request.headers } }).catch((error: unknown) => {
    // Cloudflare's number for a range outside the file.
    if (String(error).includes("(10039)")) return "outside" as const
    throw error
  })
  if (file === "outside") return outside()
  if (file === null) return new Response("That file is missing from storage.", { status: 404 })
  headers.set("etag", file.httpEtag)
  if (!("body" in file)) return new Response(null, { status: request.headers.has("if-none-match") ? 304 : 412, headers })
  if (zipped) {
    if (!/\bgzip\b/.test(request.headers.get("accept-encoding") ?? "")) {
      return new Response(file.body.pipeThrough(new DecompressionStream("gzip")), { headers })
    }
    headers.set("content-encoding", "gzip")
    return new Response(file.body, { headers, encodeBody: "manual" })
  }
  headers.set("accept-ranges", "bytes")
  // Cloudflare's local runtime sends the whole file for such a range.
  if (Number(/^bytes=(\d+)-/.exec(request.headers.get("range") ?? "")?.[1] ?? 0) >= Math.max(file.size, 1)) return outside()
  const { offset = 0, length = file.size } = request.headers.has("range") && file.range !== undefined && "offset" in file.range ? file.range : {}
  headers.set("content-length", `${length}`)
  if (length === file.size) return new Response(file.body, { headers })
  headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${file.size}`)
  return new Response(file.body, { status: 206, headers })
}
