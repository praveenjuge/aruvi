import { Context, Effect, Layer, Option, Result, Schema, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { IpNetwork, NetAddress } from "effect/net"
import * as NodeDns from "node:dns/promises"
import { InstanceSettings } from "../InstanceSettings.ts"

export class FetchFailed extends Schema.TaggedError<FetchFailed>()("FetchFailed", {
  message: Schema.String,
  /** True when trying again later might work, such as a timeout or a 503. */
  retryable: Schema.Boolean
}) {}

export interface FetchedPage {
  readonly url: string
  readonly status: number
  readonly contentType: string
  readonly body: Uint8Array
}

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

const checkHost = Effect.fnUntraced(function*(url: URL, allowPrivate: boolean) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return yield* new FetchFailed({ message: "Only web addresses can be fetched.", retryable: false })
  }
  if (allowPrivate) return
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const literal = Result.isSuccess(NetAddress.ipFromString(host))
  const addresses = literal
    ? [host]
    : yield* Effect.tryPromise({
      try: () => NodeDns.lookup(host, { all: true, verbatim: true }).then((found) => found.map((a) => a.address)),
      catch: () => new FetchFailed({ message: "That site's address couldn't be found.", retryable: true })
    })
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
  readonly get: (url: string, options?: { readonly maxBytes?: number; readonly accept?: string }) => Effect.Effect<FetchedPage, FetchFailed>
}>()("aruvi/SafeFetch") {
  static readonly layer = Layer.effect(
    SafeFetch,
    Effect.gen(function*() {
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.setHeaders({ "user-agent": userAgent, "accept-language": "en;q=0.9, *;q=0.5" }))
      )
      const settings = yield* InstanceSettings

      const readBody = (stream: Stream.Stream<Uint8Array, unknown>, maxBytes: number) =>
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

      const get = Effect.fn("SafeFetch.get")(function*(input: string, options?: { readonly maxBytes?: number; readonly accept?: string }) {
        const maxBytes = options?.maxBytes ?? 15 * 1024 * 1024
        const { allowPrivateNetworkFetch } = yield* settings.get
        let url = new URL(input)
        for (let hop = 0; hop <= maxRedirects; hop++) {
          yield* checkHost(url, allowPrivateNetworkFetch)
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
              retryable: response.status === 429 || response.status >= 500
            })
          }
          const declared = Number(response.headers["content-length"] ?? "0")
          if (declared > maxBytes) return yield* new FetchFailed({ message: "That page is too large to save.", retryable: false })
          const body = yield* readBody(response.stream, maxBytes)
          return { url: url.toString(), status: response.status, contentType: response.headers["content-type"] ?? "", body }
        }
        return yield* new FetchFailed({ message: "The page redirected too many times.", retryable: false })
      })

      return SafeFetch.of({ get })
    })
  ).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" }))
  )
}
