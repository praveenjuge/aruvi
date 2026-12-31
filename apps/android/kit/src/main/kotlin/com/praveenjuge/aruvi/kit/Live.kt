package com.praveenjuge.aruvi.kit

import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** Listens for changes to the library, and connects again when the line drops. */
class LiveUpdates(private val client: Client, private val pingEvery: Long = 30_000, private val firstWait: Long = 2_000) {
    /** Runs until it's cancelled. `null` means it was away for a while, so anything may have changed. */
    suspend fun listen(tell: suspend (List<LibraryEvent>?) -> Unit) {
        var wait = firstWait
        // The app reads everything as it opens, so only a line that dropped or was turned away leaves something to catch up on.
        var isBehind = false
        while (currentCoroutineContext().isActive) {
            val heard = Channel<String>(Channel.UNLIMITED)
            val socket = client.sockets.newWebSocket(client.events(), object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) { heard.trySend(text) }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); heard.close() }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { heard.close() }
            })
            try {
                coroutineScope {
                    // An answer to a ping is how it shows that it's open.
                    val ping = launch { while (true) { socket.send("ping"); delay(pingEvery) } }
                    var isOpen = false
                    for (text in heard) {
                        if (!isOpen) {
                            isOpen = true
                            wait = firstWait
                            if (isBehind) tell(null)
                            isBehind = false
                        }
                        val events = runCatching { json.decodeFromString<List<LibraryEvent>>(text) }.getOrNull()
                        if (!events.isNullOrEmpty()) tell(events)
                    }
                    ping.cancel()
                }
            } finally {
                socket.cancel()
            }
            isBehind = true
            delay(wait)
            wait = minOf(wait * 2, 60_000)
        }
    }
}
