import { Context, Layer } from "effect"

export interface AgentUrls {
  /** The MCP endpoint, which is also the OAuth resource agents ask for. */
  readonly mcpResource: string
  readonly apiResource: string
}

const agentUrls = (publicUrl: string): AgentUrls => ({
  mcpResource: `${publicUrl}/mcp`,
  apiResource: `${publicUrl}/api/v1`
})

/**
 * The web address someone is using Aruvi at. One library can answer at more
 * than one, such as a workers.dev address and later its owner's own domain,
 * so only what builds links or checks sign-ins may ask for this. The library
 * and its jobs never do.
 */
export class Address extends Context.Service<Address, {
  readonly publicUrl: string
  readonly agents: AgentUrls
}>()("aruvi/Address") {
  static readonly layerOf = (publicUrl: string) => Layer.succeed(Address, Address.of({ publicUrl, agents: agentUrls(publicUrl) }))
}
