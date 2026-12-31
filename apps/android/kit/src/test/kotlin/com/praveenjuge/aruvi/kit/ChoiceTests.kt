package com.praveenjuge.aruvi.kit

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChoiceTests {
    private val choice = Choice()
    private val gate = CompletableDeferred<Unit>()

    @Test fun leavesOutAnAnswerFromBeforeAPick() = runBlocking {
        val answer = async(start = CoroutineStart.UNDISPATCHED) { choice.read { gate.await(); true } }
        choice.send {}
        gate.complete(Unit)
        assertNull(answer.await())
    }

    @Test fun leavesOutAnAnswerAskedForWhileAPickIsSent() = runBlocking {
        val sent = launch(start = CoroutineStart.UNDISPATCHED) { choice.send { gate.await() } }
        assertNull(choice.read { true })
        gate.complete(Unit)
        sent.join()
        assertEquals(false, choice.read { false })
    }
}
