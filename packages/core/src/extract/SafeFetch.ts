import { Context, Effect, FileSystem, Layer, Schema, Sink, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { sniffFile } from "../files/FileTypes.ts"

export class FetchFailed extends Schema.TaggedError<FetchFailed>()("FetchFailed", {
  message: Schema.String,
  /** True when trying again later might work, such as a timeout or a 503. */
  retryable: Schema.Boolean,
  /** True when the page or its site seems to be gone: a 404 or 410, or a name that doesn't resolve. */
  gone: Schema.optional(Schema.Boolean)
}) {}

export interface FetchedPage {
  readonly url: string
  readonly status: number
  readonly contentType: string
  readonly body: Uint8Array
  /** Where an image or PDF was put when `fileAt` was given. `body` then holds only its start. */
  readonly file?: string
}

export interface FetchOptions {
  readonly maxBytes?: number
  readonly accept?: string
  readonly statusOnly?: boolean
  /** Where to write an image or PDF of up to `maxBytes` as it comes in, so a large one never sits in memory. */
  readonly fileAt?: { readonly path: string; readonly maxBytes: number }
}

/** YouTube's own hosts, over https: the only places `videoFetch` goes. */
export const isVideoApi = (url: URL) =>
  url.protocol === "https:" && (url.hostname === "youtube.com" || url.hostname.endsWith(".youtube.com"))
const videoMaxBytes = 5 * 1024 * 1024
const nullBodyStatuses = new Set([101, 204, 205, 304])

const userAgent = "Mozilla/5.0 (compatible; Aruvi/1.0; +https://github.com/praveenjuge/aruvi)"
const maxRedirects = 5

/**
 * What Cloudflare answers itself when a site's name doesn't resolve, or
 * resolves to a private network: a 530 with this in it.
 */
const NAME_NOT_FOUND = "error code: 1016"

const checkProtocol = (url: URL) =>
  url.protocol === "http:" || url.protocol === "https:"
    ? Effect.void
    : new FetchFailed({ message: "Only web addresses can be fetched.", retryable: false })

/**
 * Fetches public web pages for saved links, with a cap on redirects and on
 * how much is read. Cloudflare refuses private network addresses, and names
 * that point at one, for every request a Worker makes.
 */
export class SafeFetch extends Context.Service<SafeFetch, {
  readonly get: (url: string, options?: FetchOptions) => Effect.Effect<FetchedPage, FetchFailed>
  /**
   * Sends JSON to an address, for webhooks.
   * Redirects aren't followed. Answers with the response's status.
   */
  readonly postJson: (url: string, body: string, headers: Record<string, string>) => Effect.Effect<number, FetchFailed>
  /**
   * A `fetch` that reaches only YouTube, for reading a video's captions.
   * Redirects are handed back, not followed, so it never leaves YouTube.
   */
  readonly videoFetch: typeof globalThis.fetch
}>()("aruvi/SafeFetch") {
  static readonly layer = Layer.effect(
    SafeFetch,
    Effect.gen(function*() {
      const base = yield* HttpClient.HttpClient
      const client = base.pipe(
        HttpClient.mapRequest(HttpClientRequest.setHeaders({ "user-agent": userAgent, "accept-language": "en;q=0.9, *;q=0.5" }))
      )

      const fs = yield* FileSystem.FileSystem
      const tooLarge = new FetchFailed({ message: "That page is too large to save.", retryable: false })
      const stopped = new FetchFailed({ message: "The page stopped loading.", retryable: true })

      /** Reads a page into memory, or writes an image or PDF to `fileAt`. Its first bytes say which it is. */
      const readPageOrFile = <E>(stream: Stream.Stream<Uint8Array, E>, declared: number, maxBytes: number, fileAt: NonNullable<FetchOptions["fileAt"]>) =>
        Effect.gen(function*() {
          const [start, rest] = yield* Stream.peel(
            Stream.mapError(stream, () => stopped),
            Sink.fold(() => new Uint8Array(), (read) => read.byteLength < 1024, (read, chunk: Uint8Array) => Effect.succeed(Buffer.concat([read, chunk])))
          )
          const isFile = sniffFile(start) !== undefined
          const limit = isFile ? fileAt.maxBytes : maxBytes
          if (declared > limit) return yield* tooLarge
          const whole = Stream.concat(Stream.succeed(start), rest)
          if (!isFile) return { body: yield* readBody(whole, limit) }
          let size = 0
          yield* whole.pipe(
            Stream.tap((chunk) => {
              size += chunk.byteLength
              return size > limit ? Effect.fail(tooLarge) : Effect.void
            }),
            Stream.run(fs.sink(fileAt.path)),
            Effect.mapError((error) => error instanceof FetchFailed ? error : new FetchFailed({ message: "That file couldn't be saved.", retryable: true }))
          )
          return { body: start.slice(0, 1024), file: fileAt.path }
        }).pipe(Effect.scoped)

      const readBody = <E>(stream: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
        Effect.gen(function*() {
          const chunks: Array<Uint8Array> = []
          let size = 0
          yield* Stream.runForEach(stream, (chunk) => {
            size += chunk.byteLength
            if (size > maxBytes) return Effect.fail(tooLarge)
            chunks.push(chunk)
            return Effect.void
          }).pipe(Effect.mapError((error) => error instanceof FetchFailed ? error : stopped))
          return Buffer.concat(chunks)
        })

      const get = Effect.fn("SafeFetch.get")(function*(input: string, options?: FetchOptions) {
        const maxBytes = options?.maxBytes ?? 15 * 1024 * 1024
        let url = new URL(input)
        for (let hop = 0; hop <= maxRedirects; hop++) {
          yield* checkProtocol(url)
          const response = yield* client.get(url, { headers: { accept: options?.accept ?? "text/html,application/xhtml+xml,application/pdf,image/*;q=0.9,*/*;q=0.8" } }).pipe(
            Effect.timeout("20 seconds"),
            Effect.mapError((error) =>
              new FetchFailed({
                message: error._tag === "TimeoutError" ? "The site took too long to answer." : "The site couldn't be reached.",
                retryable: true
              })
            )
          )
          if (response.status >= 300 && response.status < 400 && response.headers["location"] !== undefined) {
            url = new URL(response.headers["location"], url)
            continue
          }
          if (response.status === 530 && new TextDecoder().decode(yield* readBody(response.stream, 64 * 1024).pipe(Effect.orElseSucceed(() => new Uint8Array()))).includes(NAME_NOT_FOUND)) {
            return yield* new FetchFailed({ message: "That site's address couldn't be found.", retryable: true, gone: true })
          }
          if (response.status >= 400) {
            return yield* new FetchFailed({
              message: response.status === 401 || response.status === 403
                ? "The site needs a sign-in or blocked the request."
                : response.status === 404 || response.status === 410
                ? "The page wasn't found."
                : `The site answered with an error (${response.status}).`,
              retryable: response.status === 429 || response.status >= 500,
              gone: response.status === 404 || response.status === 410
            })
          }
          if (options?.statusOnly === true) {
            // Reading one piece and stopping lets the connection go.
            yield* Stream.runDrain(Stream.take(response.stream, 1)).pipe(Effect.ignore)
            return { url: url.toString(), status: response.status, contentType: response.headers["content-type"] ?? "", body: new Uint8Array() }
          }
          const declared = Number(response.headers["content-length"] ?? "0")
          const fetched = { url: url.toString(), status: response.status, contentType: response.headers["content-type"] ?? "" }
          // A page that says it's HTML is one, whatever it starts with.
          if (options?.fileAt !== undefined && !/html/i.test(fetched.contentType)) {
            return { ...fetched, ...(yield* readPageOrFile(response.stream, declared, maxBytes, options.fileAt)) }
          }
          if (declared > maxBytes) return yield* tooLarge
          return { ...fetched, body: yield* readBody(response.stream, maxBytes) }
        }
        return yield* new FetchFailed({ message: "The page redirected too many times.", retryable: false })
      })

      const postJson = Effect.fn("SafeFetch.postJson")(function*(input: string, body: string, headers: Record<string, string>) {
        const url = yield* Effect.try({
          try: () => new URL(input),
          catch: () => new FetchFailed({ message: "That isn't a web address.", retryable: false })
        })
        yield* checkProtocol(url)
        const request = HttpClientRequest.post(url, { headers }).pipe(HttpClientRequest.bodyText(body, "application/json"))
        const response = yield* client.execute(request).pipe(
          Effect.timeout("10 seconds"),
          Effect.mapError((error) =>
            new FetchFailed({
              message: error._tag === "TimeoutError" ? "The address took too long to answer." : "The address couldn't be reached.",
              retryable: true
            })
          )
        )
        // The body isn't needed; read a little so the connection can be reused.
        yield* readBody(response.stream, 64 * 1024).pipe(Effect.ignore)
        return response.status
      })

      const services = yield* Effect.context<never>()
      const run = Effect.runPromiseWith(services)
      const videoFetch = (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (!isVideoApi(url)) return Promise.reject(new TypeError("Only YouTube can be reached here."))
        const headers = new Headers(init?.headers)
        const method = init?.method?.toUpperCase() === "POST" ? "POST" : "GET"
        let request = HttpClientRequest.make(method)(url, { headers: Object.fromEntries(headers) })
        if (typeof init?.body === "string") {
          request = HttpClientRequest.bodyText(request, init.body, headers.get("content-type") ?? undefined)
        }
        return run(
          base.execute(request).pipe(
            Effect.flatMap((response) =>
              readBody(response.stream, videoMaxBytes).pipe(
                Effect.map((body) =>
                  new Response(nullBodyStatuses.has(response.status) ? null : body, {
                    status: response.status,
                    headers: Object.entries(response.headers).filter(([name]) => name !== "content-encoding" && name !== "content-length")
                  })
                )
              )
            ),
            Effect.timeout("20 seconds")
          ),
          { signal: init?.signal ?? undefined }
        )
      }

      return SafeFetch.of({ get, postJson, videoFetch: videoFetch as typeof globalThis.fetch })
    })
  ).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" }))
  )
}
