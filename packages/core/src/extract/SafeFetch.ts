import { Context, Effect, Layer, Option, Result, Schema, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { Dns, IpNetwork, NetAddress } from "effect/net"
import { InstanceSettings } from "../InstanceSettings.ts"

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
}

/** YouTube's own hosts, over https: the only places `videoFetch` goes. */
export const isVideoApi = (url: URL) =>
  url.protocol === "https:" && (url.hostname === "youtube.com" || url.hostname.endsWith(".youtube.com"))
const videoMaxBytes = 5 * 1024 * 1024
const nullBodyStatuses = new Set([101, 204, 205, 304])

const userAgent = "Mozilla/5.0 (compatible; Aruvi/1.0; +https://github.com/praveenjuge/aruvi)"
const maxRedirects = 5

/** Networks a fetch must never reach unless the admin allows private networks. */
const privateNetworks = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
  "::/128",
  "::1/128",
  "64:ff9b::/96",
  "100::/64",
  "2001:db8::/32",
  "fc00::/7",
  "fe80::/10",
  "ff00::/8"
].map(IpNetwork.fromStringUnsafe)

export const isPrivateAddress = (input: string) => {
  const parsed = NetAddress.ipFromString(input.replace(/^\[|\]$/g, ""))
  if (Result.isFailure(parsed)) return true
  let address = parsed.success
  if (NetAddress.isIpv6Address(address)) {
    const mapped = NetAddress.fromIpv4Mapped(address)
    if (Option.isSome(mapped)) address = mapped.value
  }
  return privateNetworks.some((network) => IpNetwork.contains(network, address))
}

// Dns is experimental in Effect 4.2. It asks the operating system's resolver,
// as connections do, so the address checked is the address fetched.
// oxlint-disable-next-line effecttsgo/experimental-api-usage -- see above
const checkHost = Effect.fnUntraced(function*(dns: Dns.Dns["Service"], url: URL, allowPrivate: boolean) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return yield* new FetchFailed({ message: "Only web addresses can be fetched.", retryable: false })
  }
  if (allowPrivate) return
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const literal = Result.isSuccess(NetAddress.ipFromString(host))
  const addresses = literal
    ? [host]
    : yield* dns.lookup(host).pipe(
      Effect.map((found) => found.map(NetAddress.formatIp)),
      Effect.mapError(() => new FetchFailed({ message: "That site's address couldn't be found.", retryable: true, gone: true }))
    )
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    return yield* new FetchFailed({ message: "That address is on a private network, which this Aruvi doesn't fetch.", retryable: false })
  }
})

/**
 * Fetches public web pages for saved links. Every redirect is checked again,
 * bodies are capped, and private network addresses are refused unless the
 * admin allows them.
 */
export class SafeFetch extends Context.Service<SafeFetch, {
  readonly get: (url: string, options?: { readonly maxBytes?: number; readonly accept?: string; readonly statusOnly?: boolean }) => Effect.Effect<FetchedPage, FetchFailed>
  /**
   * Sends JSON to an address with the same network checks, for webhooks.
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
      const settings = yield* InstanceSettings
      // oxlint-disable-next-line effecttsgo/experimental-api-usage -- see checkHost
      const dns = yield* Dns.Dns

      const readBody = <E>(stream: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
        Effect.gen(function*() {
          const chunks: Array<Uint8Array> = []
          let size = 0
          yield* Stream.runForEach(stream, (chunk) => {
            size += chunk.byteLength
            if (size > maxBytes) return Effect.fail(new FetchFailed({ message: "That page is too large to save.", retryable: false }))
            chunks.push(chunk)
            return Effect.void
          }).pipe(Effect.mapError((error) => error instanceof FetchFailed ? error : new FetchFailed({ message: "The page stopped loading.", retryable: true })))
          return Buffer.concat(chunks)
        })

      const get = Effect.fn("SafeFetch.get")(function*(input: string, options?: { readonly maxBytes?: number; readonly accept?: string; readonly statusOnly?: boolean }) {
        const maxBytes = options?.maxBytes ?? 15 * 1024 * 1024
        const { allowPrivateNetworkFetch } = yield* settings.get
        let url = new URL(input)
        for (let hop = 0; hop <= maxRedirects; hop++) {
          yield* checkHost(dns, url, allowPrivateNetworkFetch)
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
          if (declared > maxBytes) return yield* new FetchFailed({ message: "That page is too large to save.", retryable: false })
          const body = yield* readBody(response.stream, maxBytes)
          return { url: url.toString(), status: response.status, contentType: response.headers["content-type"] ?? "", body }
        }
        return yield* new FetchFailed({ message: "The page redirected too many times.", retryable: false })
      })

      const postJson = Effect.fn("SafeFetch.postJson")(function*(input: string, body: string, headers: Record<string, string>) {
        const { allowPrivateNetworkFetch } = yield* settings.get
        const url = yield* Effect.try({
          try: () => new URL(input),
          catch: () => new FetchFailed({ message: "That isn't a web address.", retryable: false })
        })
        yield* checkHost(dns, url, allowPrivateNetworkFetch)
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
