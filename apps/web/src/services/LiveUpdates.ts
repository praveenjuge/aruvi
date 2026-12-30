import { LibraryEvent } from "@aruvi/api/domain/Item"
import { Effect, Layer, Option, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Keys } from "./ApiClient.ts"
import { watchForUpdate } from "./AppUpdate.ts"

const decodeChanges = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(LibraryEvent)))

/** Often enough that nothing on the way drops a quiet connection. */
const PING_EVERY = 30_000
const FIRST_RETRY = 1000
const LONGEST_RETRY = 60_000

/**
 * Listens for changes to the library and refreshes the views that show what
 * changed, so edits by agents and other tabs appear on their own. After a
 * reconnect everything refreshes, since changes may have been missed. A tab
 * nobody is looking at waits to reconnect until someone does. Coming back to a
 * tab is also when it looks for a newer version of the app.
 */
export const LiveUpdates = Layer.effectDiscard(Effect.gen(function*() {
  const reactivity = yield* Reactivity.Reactivity
  const { look } = yield* watchForUpdate
  const lookForUpdate = Effect.runForkWith(yield* Effect.context<never>())
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      let socket: WebSocket | undefined
      let opened = false
      let retryIn = FIRST_RETRY
      let retry: ReturnType<typeof setTimeout> | undefined
      let closed = false

      const connect = () => {
        clearTimeout(retry)
        const connection = socket = new WebSocket(new URL("/api/v1/events", location.href.replace(/^http/, "ws")))
        connection.addEventListener("open", () => {
          retryIn = FIRST_RETRY
          if (opened) {
            reactivity.invalidateUnsafe([Keys.items, Keys.folders, Keys.tags, Keys.activity])
            // An update cuts every connection, so this is often the first sign of one.
            lookForUpdate(look)
          }
          opened = true
        })
        // A malformed message, or the answer to a ping, changes nothing.
        connection.addEventListener("message", ({ data }) =>
          Option.map(decodeChanges(data), (changes) => {
            for (const change of changes) reactivity.invalidateUnsafe([change.kind, Keys.activity, ...change.ids.map((id) => `item:${id}`)])
          }))
        connection.addEventListener("close", () => {
          if (closed || connection !== socket) return
          socket = undefined
          if (document.hidden) return
          retry = setTimeout(connect, retryIn)
          retryIn = Math.min(retryIn * 2, LONGEST_RETRY)
        })
      }
      const reconnect = () => {
        if (document.hidden) return
        if (socket === undefined) connect()
        lookForUpdate(look)
      }
      const ping = setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) socket.send("ping")
      }, PING_EVERY)
      document.addEventListener("visibilitychange", reconnect)
      window.addEventListener("online", reconnect)
      connect()

      return () => {
        closed = true
        clearTimeout(retry)
        clearInterval(ping)
        document.removeEventListener("visibilitychange", reconnect)
        window.removeEventListener("online", reconnect)
        socket?.close()
      }
    }),
    (stop) => Effect.sync(stop)
  )
}))
