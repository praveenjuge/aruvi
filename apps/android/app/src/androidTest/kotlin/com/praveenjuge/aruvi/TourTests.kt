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
        await(item("Effect docs"))
        app.onAllNodes(item("Effect docs")).onFirst().performClick()
        await(hasTestTag("reader"))
        picture("reader", 2500)
        tag("reader").performTouchInput { swipeUp() }
        picture("reader-text")
        back()
        for (tab in Tab.entries.drop(1)) {
            tag("tab-${tab.name}").performClick()
            picture(tab.name.lowercase())
        }
        tag("tab-Everything").performClick()
        tag("search").performClick()
        picture("search")
        tag("leave-search").performClick()
        app.onAllNodes(item("Effect docs")).onFirst().performTouchInput { longClick() }
        app.onNodeWithText(words(R.string.details)).performClick()
        await(hasTestTag("details"))
        picture("details", 1500)
        tag("folder").performClick()
        picture("folder-chooser")
        tag("find").assertExists()
        app.onAllNodesWithTag("done").onLast().performClick()
        awaitGone(hasTestTag("find"))
        tag("tags").performClick()
        picture("tag-chooser")
        app.onAllNodesWithTag("done").onLast().performClick()
        awaitGone(hasTestTag("find"))
        tag("done").performClick()
        awaitGone(hasTestTag("details"))
        tag("tab-Explore").performClick()
        for ((spot, name) in listOf(R.string.highlights to "highlights", R.string.shuffle to "shuffle")) {
            press(spot)
            picture(name, 2000)
            back()
        }
        for (spot in listOf("Folders", "Tags")) {
            tag("all-$spot").performScrollTo().performClick()
            picture(spot.lowercase())
            back()
        }
        for ((row, name) in listOf(R.string.activity to "activity")) {
            press(row)
            picture(name, 2000)
            back()
        }
        tag("tab-Settings").performClick()
        for (menu in listOf("theme", "language")) {
            tag(menu).performClick()
            picture("$menu-menu")
            back()
        }
        for ((row, name) in listOf(R.string.devices to "devices", R.string.storage to "storage", R.string.delete_account to "delete-account")) {
            press(row)
            picture(name, 2000)
            back()
        }
        tag("tab-Everything").performClick()
    }
}
