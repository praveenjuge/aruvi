package com.praveenjuge.aruvi.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UndoneTests {
    private val undone = Undone()
    private val item = Item("b", title = "Back")
    private val old = item.copy(state = ItemState.Trashed)

    @Test fun anOlderAnswerDoesntTakeAwayWhatCameBack() {
        val release = undone.hold(mapOf("b" to item))
        assertEquals(item, undone.over(old))
        assertEquals(listOf("a", "b", "c"), undone.into(listOf("a", "c"), shown = listOf("a", "b", "c")))
        release()
        assertEquals(old, undone.over(old))
        assertEquals(listOf("a", "c"), undone.into(listOf("a", "c"), shown = listOf("a", "b", "c")))
    }

    @Test fun anOlderAnswerDoesntBringBackASaveThatWasUndone() {
        undone.hold(mapOf("b" to null))
        assertNull(undone.over(item))
        assertEquals(listOf("a"), undone.into(listOf("a"), shown = listOf("b", "a")))
    }
}
