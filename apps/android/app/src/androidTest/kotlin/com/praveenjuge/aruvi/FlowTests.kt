package com.praveenjuge.aruvi

import android.content.ContentValues
import android.content.Intent
import android.provider.MediaStore
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import org.junit.Before
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class FlowTests : AruviTest() {
    @Before fun start() = signIn()

    @Test fun savesANoteFindsItAndTakesItBack() {
        val name = "Android test ${System.currentTimeMillis()}"
        tag("tab-Add").performClick()
        tag("new").performTextInput("$name\nwith a second line")
        tag("save").performClick()
        tag("tab-Everything").performClick()
        await(item(name))
        tag("search").performTextInput(name)
        await(item(name))
        tag("leave-search").performClick()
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

    @Test fun filesSomethingInANewFolderWithANewTag() {
        val stamp = "${System.currentTimeMillis()}"
        val name = "Filed $stamp"
        tag("tab-Add").performClick()
        tag("new").performTextInput(name)
        tag("folder").performScrollTo().performClick()
        tag("find").performTextInput("Folder $stamp")
        app.onNodeWithText(words(R.string.make_x, "Folder $stamp")).performClick()
        awaitGone(hasTestTag("find"))
        tag("tags").performScrollTo().performClick()
        tag("find").performTextInput("tag$stamp")
        app.onNodeWithText(words(R.string.add_the_tag_x, "tag$stamp")).performClick()
        tag("done").performClick()
        awaitGone(hasTestTag("find"))
        tag("save").performClick()

        tag("tab-Explore").performClick()
        tag("all-Folders").performScrollTo().performClick()
        tag("find").performTextInput(stamp)
        app.onNode(hasText("Folder $stamp") and hasTestTag("folder-row")).performClick()
        await(item(name))
        // Its new name comes back from the server with the id it has there.
        app.onAllNodes(item(name)).onFirst().performTouchInput { longClick() }
        app.onNodeWithText(words(R.string.move_to_trash)).performClick()
        awaitGone(item(name))
        app.onNodeWithContentDescription(words(R.string.item_actions)).performClick()
        app.onNodeWithText(words(R.string.delete_folder)).performClick()
        await(hasText(words(R.string.deleted_x_its_items_stay, "Folder $stamp")))
        await(hasTestTag("find"))
        awaitGone(hasText("Folder $stamp") and hasTestTag("folder-row"))
        back()
    }

    @Test fun savesWhatAnotherAppSharesWithoutAsking() {
        val name = "Shared ${System.currentTimeMillis()}"
        context.startActivity(Intent(Intent.ACTION_SEND).setClass(context, ShareActivity::class.java).setType("text/plain").putExtra(Intent.EXTRA_TEXT, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        await(hasTestTag("shared") and hasText(words(R.string.just_saved)))
        picture("share")
        tag("undo").performClick()
        awaitGone(hasTestTag("shared"))
    }

    @Test fun writesOnAnItemFromItsDetails() {
        tag("pill-Link").performClick()
        await(item("Effect docs"))
        app.onAllNodes(item("Effect docs")).onFirst().performTouchInput { longClick() }
        app.onNodeWithText(words(R.string.details)).performClick()
        val words = "Noted ${System.currentTimeMillis()}"
        tag("note").performScrollTo().performClick()
        tag("note-text").performTextReplacement(words)
        tag("save-note").performClick()
        await(hasTestTag("note") and hasText(words))
        tag("note").performClick()
        tag("note-text").performTextReplacement("")
        tag("save-note").performClick()
        await(hasTestTag("note") and hasText(words(R.string.add_a_note)))
        tag("done").performClick()
        awaitGone(hasTestTag("details"))
    }

    @Test fun takesAPhotoInAFormatBrowsersDoNotShow() {
        val name = "Photo ${System.currentTimeMillis()}"
        val files = context.contentResolver
        val photo = files.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "$name.bmp")
            put(MediaStore.Images.Media.MIME_TYPE, "image/bmp")
        })!!
        try {
            files.openOutputStream(photo)!!.use { it.write(bitmap(8, 8)) }
            context.startActivity(Intent(Intent.ACTION_SEND).setClass(context, ShareActivity::class.java).setType("image/bmp").putExtra(Intent.EXTRA_STREAM, photo).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            await(hasTestTag("shared") and hasText(words(R.string.just_saved)))
            app.onAllNodesWithText(name).onFirst().assertExists()
            tag("undo").performClick()
            awaitGone(hasTestTag("shared"))
        } finally { files.delete(photo, null, null) }
    }

    /** A green picture, byte by byte: Android reads this format and doesn't write it. */
    private fun bitmap(width: Int, height: Int): ByteArray = ByteBuffer.allocate(54 + width * height * 3).order(ByteOrder.LITTLE_ENDIAN).apply {
        put("BM".toByteArray()).putInt(capacity()).putInt(0).putInt(54)
        putInt(40).putInt(width).putInt(height).putShort(1).putShort(24).putInt(0).putInt(0).putInt(2835).putInt(2835).putInt(0).putInt(0)
        repeat(width * height) { put(byteArrayOf(0x3B, 0x7A, 0x2B)) }
    }.array()
}
