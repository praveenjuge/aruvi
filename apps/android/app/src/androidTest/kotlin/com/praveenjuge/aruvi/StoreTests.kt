package com.praveenjuge.aruvi

import androidx.compose.ui.test.*
import org.junit.Before
import org.junit.Test

/** Takes Google Play's pictures of the sample library. `store/pictures.sh` runs it. */
class StoreTests : AruviTest() {
    @Before fun start() = signIn()

    private val article = item("Waterfalls")
    private fun search(words: String) {
        tag("search").performClick()
        tag("search").performTextReplacement(words)
        tag("search").performImeAction()
    }

    @Test fun light() {
        picture("1-everything", 5000)
        search("yosemite")
        await(article)
        app.onAllNodes(article).onFirst().performClick()
        await(hasTestTag("reader"))
        picture("2-reader", 8000)
        back()
        search("japan")
        await(item("Wabi-sabi"))
        picture("3-search", 5000)
        tag("leave-search").performClick()
        await(hasTestTag("tab-Explore"))
        tag("tab-Explore").performClick()
        picture("4-explore")
        tag("tab-Add").performClick()
        tag("new").performTextInput("https://en.wikipedia.org/wiki/Stepwell")
        picture("5-add", 1500)
        tag("new").performTextClearance()
    }

    @Test fun dark() = picture("6-dark", 5000)
}
