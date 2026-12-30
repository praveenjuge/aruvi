import { DurableObject } from "cloudflare:workers"

/** On the accounts' answer to a tab that may listen: whose it is. */
export const TAB_OWNER = "x-aruvi-tab-owner"

/**
 * Holds the connections of one person's open tabs, and rings them when their
 * library changes. It keeps no timers or data, so Cloudflare can put it to sleep with
 * the connections still open. The library couldn't: its job queue always keeps a
 * timer, and an open tab would keep it awake and billed all day.
 */
export class Tabs extends DurableObject {
  constructor(state: DurableObjectState, env: unknown) {
    super(state, env as never)
    // Answered without waking up.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  override fetch() {
    const { 0: tab, 1: connection } = new WebSocketPair()
    this.ctx.acceptWebSocket(connection)
    return new Response(null, { status: 101, webSocket: tab })
  }

  ring(message: string) {
    for (const connection of this.ctx.getWebSockets()) {
      try {
        connection.send(message)
      } catch {
        // The tab just closed.
      }
    }
  }

  /** Closes every connection. A tab that's still signed in opens a new one, and is asked who it is. */
  hangUp() {
    for (const connection of this.ctx.getWebSockets()) connection.close(1000, "Sign in again.")
  }

  override webSocketMessage() {}

  override webSocketClose(connection: WebSocket) {
    connection.close()
  }
}
