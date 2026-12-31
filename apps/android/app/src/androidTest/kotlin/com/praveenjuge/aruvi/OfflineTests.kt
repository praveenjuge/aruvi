package com.praveenjuge.aruvi

import androidx.compose.ui.test.*
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** Goes between the app and its Aruvi, and can be cut or slowed. The phone's own connection has no part in reaching this Mac. */
private class Relay(private val to: Int) {
    private var door: ServerSocket? = null
    private val open = mutableListOf<Socket>()
    /** How long each answer waits, in milliseconds. */
    @Volatile var wait = 0L
    /** Acts like Aruvi 0.4.2 and older, which give what's saved an id of their own and don't know the app's. */
    @Volatile var isOlder = false

    fun start(port: Int = 0): Int {
        val door = ServerSocket(port, 50, InetAddress.getByName("127.0.0.1")).also { this.door = it }
        thread(isDaemon = true) {
            while (true) {
                val near = runCatching { door.accept() }.getOrNull() ?: break
                val far = runCatching { Socket("127.0.0.1", to) }.getOrNull() ?: continue.also { near.close() }
                synchronized(open) { open += near; open += far }
                val asked = AtomicBoolean()
                fun pass(from: Socket, into: Socket, change: (ByteArray) -> ByteArray) = thread(isDaemon = true) {
                    runCatching {
                        val some = ByteArray(1 shl 14)
                        while (true) {
                            val count = from.getInputStream().read(some)
                            if (count < 0) break
                            into.getOutputStream().write(change(some.copyOf(count)))
                        }
                    }
                    near.close(); far.close()
                }
                pass(near, far) {
                    asked.set(true)
                    // As long as it was, so the length the app gave still holds.
                    if (isOlder) String(it, Charsets.ISO_8859_1).replace("\"id\":", "\"no\":").toByteArray(Charsets.ISO_8859_1) else it
                }
                pass(far, near) { it.also { if (asked.getAndSet(false)) Thread.sleep(wait) } }
            }
        }
        return door.localPort
    }

    fun cut() { door?.close(); synchronized(open) { open.forEach { it.close() }; open.clear() } }
}

class OfflineTests : AruviTest() {
    private val relay by lazy { Relay(address.substringAfterLast(":").toInt()) }
    private var port = 0

    @Before fun start() {
        port = relay.start()
        if (!isSignedOut()) signOut()
        signIn("http://localhost:$port")
    }
    @After fun stop() {
        relay.cut()
        // The next test signs in to the real address.
        while (app.onAllNodesWithTag("tab-Settings").fetchSemanticsNodes().isEmpty()) back()
        signOut()
    }

    @Test fun savesAndReadsWithoutAConnection() {
        val name = "Offline ${System.currentTimeMillis()}"
        // What's in Read later comes to the device by itself.
        val library = java.io.File(context.filesDir, "library")
        app.waitUntil("Read later is here", patience) { library.walk().any { it.isFile && it.readText().contains("Why Effect?") } }
        relay.cut()

        tag("tab-Add").performClick()
        tag("new").performTextInput(name)
        tag("save").performClick()
        tag("tab-Everything").performClick()
        await(item(name))
        await(hasTestTag("status"))
        picture("offline")

        // Gone from memory too, as when Android closes the app.
        app.activityRule.scenario.recreate()
        await(item(name))
        tag("tab-Explore").performClick()
        app.onNodeWithText(words(R.string.read_later)).performClick()
        await(item("Effect docs"))
        app.onNode(item("Effect docs")).performClick()
        await(hasTestTag("text"))
        back()
        tag("tab-Everything").performClick()

        relay.start(port)
        // It goes out by itself, and the mark for what isn't sent goes with it.
        val unsent = words(R.string.not_sent_yet)
        app.waitUntil("it's sent", patience) { app.onAllNodes(item(name)).fetchSemanticsNodes().let { all -> all.isNotEmpty() && all.none { unsent in it.config.toString() } } }
        awaitGone(hasTestTag("status"))
        app.onNode(item(name)).performTouchInput { longClick() }
        app.onNodeWithText(words(R.string.move_to_trash)).performClick()
        awaitGone(item(name))
    }

    /** Holds an item, and sees its menu stay for as long as the server's answers keep coming. */
    private fun menuStays(name: String) {
        app.onNode(item(name)).performTouchInput { longClick() }
        await(hasText(words(R.string.move_to_trash)))
        val until = System.currentTimeMillis() + 9_000
        while (System.currentTimeMillis() < until) {
            app.onNodeWithText(words(R.string.move_to_trash)).assertExists("The menu stays open")
            Thread.sleep(50)
        }
    }

    @Test fun aMenuStaysOpenWhileTheServerIsSlow() {
        val name = "Slow ${System.currentTimeMillis()}"
        relay.wait = 1_500
        relay.isOlder = true
        tag("tab-Add").performClick()
        tag("new").performTextInput(name)
        tag("save").performClick()
        tag("tab-Everything").performClick()
        await(item(name))
        // The server gives it an id of its own meanwhile.
        menuStays(name)
        app.onNodeWithText(words(R.string.move_to_trash)).performClick()
        awaitGone(item(name))
        // The trash has been sent by now, and a list without the item is on its way.
        Thread.sleep(2_500)
        app.onNodeWithText(words(R.string.undo)).performClick()
        await(item(name))
        menuStays(name)
        app.onNodeWithText(words(R.string.move_to_trash)).performClick()
        awaitGone(item(name))
        relay.wait = 0
        relay.isOlder = false
    }
}
