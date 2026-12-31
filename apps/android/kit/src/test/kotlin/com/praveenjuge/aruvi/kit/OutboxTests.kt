package com.praveenjuge.aruvi.kit

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class OutboxTests {
    @get:Rule val folder = TemporaryFolder()
    private val outbox by lazy { Outbox(folder.root) }
    private val sent = mutableListOf<Change>()
    private val taking = Sender { change, _, undoing -> sent += change; Outcome(activity = undoing?.let { "undo-$it" } ?: "log", serverId = change.newId?.let { "server-$it" }) }

    @Test fun sendsInOrderAndSurvivesBeingClosed() = runTest {
        for (word in listOf("a", "b", "c")) outbox.add(Change.SaveNote(word, word))
        assertTrue(Outbox(folder.root).flush(taking))
        assertEquals(listOf("a", "b", "c"), sent.map { it.newId })
        assertEquals(emptyList<Outbox.Entry>(), Outbox(folder.root).pending())
    }

    @Test fun waitsWhileOffline() = runTest {
        outbox.add(Change.SaveNote("a", "a"))
        assertFalse(outbox.flush { _, _, _ -> throw ApiError.Offline })
        assertNull(outbox.pending().single().failure)
    }

    @Test fun whatWasMadeHereFollowsTheIdTheServerGives() = runTest {
        outbox.add(Change.MakeFolder("f", "Trips"))
        outbox.add(Change.Update(listOf("a"), Patch(folder = "f")))
        outbox.flush(taking)
        assertEquals("server-f", (sent[1] as Change.Update).patch.folder)
        assertEquals("server-f", (outbox.add(Change.RenameFolder("f", "Journeys")).change as Change.RenameFolder).id)
    }

    @Test fun aRefusedSaveStaysAndSoDoesWhatNeedsIt() = runTest {
        outbox.add(Change.SaveNote("a", "a"))
        outbox.add(Change.Update(listOf("a"), Patch(pinned = true)))
        outbox.add(Change.Trash(listOf("b")))
        assertTrue(outbox.flush { change, files, undoing -> if (change is Change.Save) throw ApiError.Refused(422, "Too long", null) else taking.send(change, files, undoing) })
        assertEquals(listOf("Too long", null), outbox.pending().map { it.failure })
        assertEquals(listOf(Change.Trash(listOf("b"))), sent)
        outbox.retry(outbox.pending()[0].id)
        outbox.flush(taking)
        assertEquals(3, sent.size)
    }

    @Test fun undoForgetsWhatWasNeverSentWithItsFile() = runTest {
        val file = outbox.keep("bytes".byteInputStream())!!
        val entry = outbox.add(Change.SaveFile("a", file, "a.pdf", "application/pdf"))
        outbox.add(Change.Update(listOf("a"), Patch(pinned = true)))
        outbox.undo(entry.id)
        assertEquals(emptyList<Outbox.Entry>(), outbox.pending())
        assertFalse(File(folder.root, file).exists())
    }

    @Test fun undoAsksTheServerOnceItsSentOrOnItsWay() = runTest {
        val gate = CompletableDeferred<Unit>()
        val undone = mutableListOf<String?>()
        val entry = outbox.add(Change.Trash(listOf("a")))
        val sending = launch { outbox.flush { change, _, undoing -> if (change is Change.Undo) undone += undoing else gate.await(); Outcome(activity = "log") } }
        yield()
        outbox.undo(entry.id)
        gate.complete(Unit)
        sending.join()
        assertEquals(listOf<String?>("log"), undone)
    }

    @Test fun aFileThatsTooBigIsntKept() {
        assertNull(outbox.keep(ByteArray(11).inputStream(), limit = 10))
        assertEquals(0, folder.root.list()!!.size)
    }
}
