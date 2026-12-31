package com.praveenjuge.aruvi.kit

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class ClientTests {
    @get:Rule val folder = TemporaryFolder()
    private val server = MockWebServer()
    private val origin get() = "http://localhost:${server.port}"
    private val client get() = Client(origin, "aruvi.session_token=secret")

    @Before fun start() = server.start()
    @After fun stop() = server.close()

    private fun answer(status: Int = 200, body: String = "{}", vararg headers: Pair<String, String>) =
        server.enqueue(MockResponse.Builder().code(status).body(body).apply { headers.forEach { addHeader(it.first, it.second) } }.build())
    private suspend fun failure(ask: suspend () -> Unit) = try { ask(); null } catch (error: ApiError) { error }

    @Test fun signsInAndKeepsOnlyTheCookie() = runBlocking {
        answer(200, "{}", "Set-Cookie" to "other=1", "Set-Cookie" to "__Secure-aruvi.session_token=abc.def%3D; Path=/; HttpOnly")
        assertEquals(Account(origin, "me@example.com", "__Secure-aruvi.session_token=abc.def%3D"), Client(origin).signIn("me@example.com", "word"))
        val asked = server.takeRequest()
        assertEquals(origin, asked.headers["Origin"])
        assertTrue(asked.headers["User-Agent"]!!.contains("(Android; "))
    }

    @Test fun tellsWhatWentWrong() = runBlocking {
        answer(401); assertEquals(ApiError.SignedOut, failure { client.folders() })
        answer(401, """{"message":"No","code":"INVALID_EMAIL_OR_PASSWORD"}"""); assertEquals(ApiError.Refused(401, "No", "INVALID_EMAIL_OR_PASSWORD"), failure { Client(origin).signIn("a", "b") })
        answer(503); assertEquals(ApiError.Busy, failure { client.folders() })
        answer(200, "<html>"); assertEquals(ApiError.NotAruvi, failure { Client(origin).hello() })
        answer(404); assertEquals(ApiError.NotAruvi, failure { Client(origin).hello() })
        assertEquals(ApiError.Offline, failure { Client("http://localhost:1").hello() })
    }

    @Test fun neverCarriesTheSignInElsewhere() = runBlocking {
        MockWebServer().use { other ->
            other.start()
            answer(302, "", "Location" to "http://localhost:${other.port}/steal")
            assertEquals(ApiError.NotAruvi, failure { client.folders() })
            assertEquals(0, other.requestCount)
        }
        assertTrue(failure { client.download("http://example.com/a.png", File(folder.root, "a")) } is ApiError.Refused)
        assertTrue(failure { client.download("//example.com/a.png", File(folder.root, "a")) } is ApiError.Refused)
    }

    @Test fun aPlusInASearchStaysAPlus() = runBlocking {
        answer(200, """{"items":[]}""")
        client.items(q = "c++ & more")
        assertEquals("c++ & more", server.takeRequest().url.queryParameter("q"))
    }

    @Test fun knowsWhetherAnAruviTakesIds() {
        fun spec(properties: String) = json.parseToJsonElement(
            """{"paths":{"/api/v1/items/notes":{"post":{"requestBody":{"content":{"application/json":{"schema":{"${'$'}ref":"#/components/schemas/N"}}}}}}},"components":{"schemas":{"N":{"properties":{$properties}}}}}""")
        assertTrue(Client.takesIds(spec(""""id":{},"note":{}""")))
        assertFalse(Client.takesIds(spec(""""note":{}""")))
        assertFalse(Client.takesIds(json.parseToJsonElement("{}")))
    }

    @Test fun anOlderAruviGetsNoIdAndTheAnswerIsRead() = runBlocking {
        answer(200, "{}")
        answer(200, """{"item":{"id":"theirs"},"change":{"activityId":"log"}}""")
        val outcome = ServerSender(client).send(Change.SaveNote("mine", "Hi"), folder.root, null)
        assertEquals("theirs" to "log", outcome.serverId to outcome.activity)
        server.takeRequest()
        assertEquals("""{"note":"Hi"}""", server.takeRequest().body!!.utf8())
    }

    @Test fun aLineThatDropsIsOpenedAgain() = runBlocking {
        val pong = object : WebSocketListener() {
            var first = true
            override fun onMessage(webSocket: WebSocket, text: String) {
                webSocket.send("pong")
                if (first) webSocket.send("""[{"kind":"item","ids":["a"]}]""")
                if (first) webSocket.close(1000, null)
                first = false
            }
            override fun onOpen(webSocket: WebSocket, response: Response) = Unit
        }
        repeat(2) { server.enqueue(MockResponse.Builder().webSocketUpgrade(pong).build()) }
        val heard = mutableListOf<List<LibraryEvent>?>()
        val back = CompletableDeferred<Unit>()
        val listening = launch { LiveUpdates(client, firstWait = 10).listen { heard += it; if (it == null) back.complete(Unit) } }
        withTimeout(5_000) { back.await() }
        listening.cancel()
        assertEquals(listOf("a"), heard[0]!!.single().ids)
        assertNull(heard[1])
    }

    @Test fun catchesUpWhenTheFirstTryFailed() = runBlocking {
        answer(503)
        server.enqueue(MockResponse.Builder().webSocketUpgrade(object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) { webSocket.send("pong") }
        }).build())
        val back = CompletableDeferred<Unit>()
        val listening = launch { LiveUpdates(client, firstWait = 10).listen { if (it == null) back.complete(Unit) } }
        try { withTimeout(3_000) { back.await() } } finally { listening.cancel() }
    }
}
