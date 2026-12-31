package com.praveenjuge.aruvi

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import org.junit.Before
import org.junit.Test

class FlowTests : AruviTest() {
    @Before fun start() = signIn()

    @Test fun savesANoteFindsItAndTakesItBack() {
        val name = "Android test ${System.currentTimeMillis()}"
        tag("tab-Add").performClick()
        tag("new").performTextInput("$name\nwith a second line")
        tag("save").performClick()
        await(item(name))
        tag("search").performTextInput(name)
        await(item(name))
        app.onNodeWithContentDescription(words(R.string.clear)).performClick()
        app.onAllNodes(item(name)).onFirst().performTouchInput { longClick() }
        app.onNodeWithText(words(R.string.move_to_trash)).performClick()
        await(hasText(words(R.string.moved_to_trash)))
        awaitGone(item(name))
        app.onNodeWithText(words(R.string.undo)).performClick()
        await(item(name))
        app.onAllNodes(item(name)).onFirst().performTouchInput { longClick() }
        app.onNodeWithText(words(R.string.move_to_trash)).performClick()
        awaitGone(item(name))
        // A message goes away by itself.
        awaitGone(hasText(words(R.string.moved_to_trash)))
    }

    @Test fun pillsNarrowTheListAndOneTapBringsAllBack() {
        val all = app.onAllNodesWithTag("item").fetchSemanticsNodes().size
        tag("pill-Note").performClick().assertIsSelected()
        tag("pill-all").assertIsNotSelected()
        app.waitUntil(15_000) { app.onAllNodesWithTag("item").fetchSemanticsNodes().let { it.isNotEmpty() && it.size <= all } }
        tag("pill-all").performClick().assertIsSelected()
    }

    @Test fun highlightsWhatIsSelectedAndTakesItBack() {
        tag("pill-Link").performClick()
        await(item("Effect docs"))
        app.onAllNodes(item("Effect docs")).onFirst().performClick()
        await(hasTestTag("text"))
        app.waitForIdle()
        // Android's own text goes by the real clock, not the test's.
        tag("text").performTouchInput { down(Offset(120f, 40f)) }
        Thread.sleep(900)
        tag("text").performTouchInput { up() }
        pressOutside(words(R.string.highlight))
        await(hasText(words(R.string.highlighted)))
        app.onNodeWithText(words(R.string.undo)).performClick()
        awaitGone(hasText(words(R.string.highlighted)))
        back()
    }

    @Test fun aTabComesBackToWhereItWas() {
        tag("tab-Explore").performClick()
        app.onNodeWithText(words(R.string.pinned)).performClick()
        await(hasText(words(R.string.search_x, words(R.string.pinned))))
        tag("tab-Settings").performClick()
        tag("tab-Explore").performClick()
        await(hasText(words(R.string.search_x, words(R.string.pinned))))
        back()
        await(hasText(words(R.string.archive)))
    }
}
