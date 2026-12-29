import { isLoopback } from "@aruvi/api/urls"
import { Context, Effect, Layer } from "effect"
import { AppConfig } from "./AppConfig.ts"

/** Where agents reach Aruvi, and whether they can at all. */
export interface AgentUrls {
  /** OAuth needs HTTPS, or a loopback address while developing. */
  readonly enabled: boolean
  /** The MCP endpoint, which is also the OAuth resource agents ask for. */
  readonly mcpResource: string
  /** The REST API, a second OAuth resource the same tokens work for. */
  readonly apiResource: string
}

const agentUrls = (publicUrl: string): AgentUrls => {
  const url = new URL(publicUrl)
  return {
    enabled: url.protocol === "https:" || isLoopback(url.hostname),
    mcpResource: `${publicUrl}/mcp`,
    apiResource: `${publicUrl}/api/v1`
  }
}

/**
 * The web address someone is using Aruvi at. One library can answer at more
 * than one, such as a workers.dev address and later its owner's own domain,
 * so only what builds links or checks sign-ins may ask for this. The library
 * and its jobs never do.
 */
export class Address extends Context.Service<Address, {
  /** The public URL as people and agents reach it, without a trailing slash. */
  readonly publicUrl: string
  readonly agents: AgentUrls
}>()("aruvi/Address") {
  static readonly layerOf = (publicUrl: string) => Layer.succeed(Address, Address.of({ publicUrl, agents: agentUrls(publicUrl) }))

  /** The one address set when the server starts. */
  static readonly layer = Layer.unwrap(Effect.map(AppConfig, (config) => Address.layerOf(config.publicUrl)))
}
