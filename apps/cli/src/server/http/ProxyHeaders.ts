import { HttpMiddleware, HttpRouter } from "effect/http"
import { IpNetwork } from "effect/net"

/**
 * Honors `X-Forwarded-*` only from a proxy on this machine or a private
 * network, such as Caddy next to Aruvi or a Docker network. A client
 * connecting directly can't spoof its address.
 */
export const ProxyHeaders = HttpRouter.middleware(
  HttpMiddleware.xForwardedHeaders({
    trustedProxies: [
      "127.0.0.0/8",
      "::1/128",
      "10.0.0.0/8",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "fc00::/7"
    ].map(IpNetwork.fromStringUnsafe)
  }),
  { global: true }
)
