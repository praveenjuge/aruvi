import { DurableObject } from "cloudflare:workers"

/** Whose tab a connection is. The Worker sets it, after the library has checked. */
export const TAB_OWNER = "x-aruvi-tab-owner"

/** Changes to one person's library, as the message their tabs get. */
export interface Ring {
  readonly userId: string
  readonly message: string
}

/**
 * Holds the connections of open tabs, and rings them when their library
 * changes. It keeps no timers or data, so Cloudflare can put it to sleep with
 * the connections still open. The library couldn't: its workers always wait
 * for something, and an open tab would keep it awake and billed all day.
 */
export class Tabs extends DurableObject {
  constructor(state: DurableObjectState, env: unknown) {
    super(state, env as never)
    // Answered without waking up.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  override fetch(request: Request) {
    const { 0: tab, 1: connection } = new WebSocketPair()
    this.ctx.acceptWebSocket(connection, [request.headers.get(TAB_OWNER)!])
    return new Response(null, { status: 101, webSocket: tab })
  }

  ring(rings: ReadonlyArray<Ring>) {
    for (const { userId, message } of rings) {
      for (const connection of this.ctx.getWebSockets(userId)) {
        try {
          connection.send(message)
        } catch {
          // The tab just closed.
        }
      }
    }
  }

  override webSocketMessage() {}

  override webSocketClose(connection: WebSocket) {
    connection.close()
  }
}
