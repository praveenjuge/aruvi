package com.praveenjuge.aruvi

import androidx.compose.ui.test.*
import org.junit.Before
import org.junit.Test

/** Goes through every page, for its pictures. */
class TourTests : AruviTest() {
    @Before fun start() = signIn()

    @Test fun everyPage() {
        picture("everything", 2500)
        tag("view").performClick()
        picture("view-menu")
        app.onNodeWithText(words(R.string.list)).performClick()
        picture("everything-list")
        tag("view").performClick()
        app.onNodeWithText(words(R.string.grid)).performClick()
        app.onAllNodesWithTag("item").onFirst().performTouchInput { longClick() }
        picture("item-menu")
        back()
        tag("pill-Link").performClick()
        await(hasTestTag("item"))
        app.waitForIdle()
        app.onAllNodesWithTag("item").onFirst().performClick()
        await(hasTestTag("reader"))
        picture("reader", 2500)
        tag("reader").performTouchInput { swipeUp() }
        picture("reader-text")
        back()
        for (tab in Tab.entries.drop(1)) {
            tag("tab-${tab.name}").performClick()
            picture(tab.name.lowercase())
        }
    }
}
