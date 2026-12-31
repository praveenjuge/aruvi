package com.praveenjuge.aruvi

import android.app.LocaleManager
import com.praveenjuge.aruvi.kit.ApiError
import com.praveenjuge.aruvi.kit.Client
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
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
        app.waitUntil(patience) { app.onAllNodesWithTag("item").fetchSemanticsNodes().let { it.isNotEmpty() && it.size <= all } }
        tag("pill-all").performClick().assertIsSelected()
    }

    @Test fun highlightsWhatIsSelectedAndTakesItBack() {
        tag("pill-Link").performClick()
        await(item("Effect docs"))
        app.onAllNodes(item("Effect docs")).onFirst().performClick()
        await(hasTestTag("text"))
        app.waitForIdle()
        pressOutside(words(R.string.highlight)) {
            // Android's own text goes by the real clock, not the test's.
            tag("text").performTouchInput { down(Offset(120f, 40f)) }
            Thread.sleep(900)
            tag("text").performTouchInput { up() }
        }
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

    @Test fun takesAChangeBackAndMakesItAgain() {
        val name = "Undone ${System.currentTimeMillis()}"
        tag("tab-Add").performClick()
        tag("new").performTextInput(name)
        tag("save").performClick()
        tag("tab-Everything").performClick()
        await(item(name))
        tag("tab-Explore").performClick()
        // The message is over the last rows until it goes.
        awaitGone(hasText(words(R.string.note_saved)))
        press(R.string.activity)
        val change = hasTestTag("change") and hasText(name, substring = true)
        await(change)
        tag("activity-by").performClick()
        app.onNodeWithText(words(R.string.agents)).performClick()
        awaitGone(change)
        tag("activity-by").performClick()
        app.onNodeWithText(words(R.string.you)).performClick()
        await(change)
        fun button(tag: String) = hasTestTag(tag) and hasContentDescription(name, substring = true)
        app.onNode(button("undo-change")).performClick()
        await(button("redo-change"))
        app.onNode(button("redo-change")).performClick()
        await(button("undo-change"))
        app.onNode(button("undo-change")).performClick()
        await(button("redo-change"))
        tag("tab-Everything").performClick()
        awaitGone(item(name))
    }

    @Test fun changesTheThemeAndTheLanguage() {
        try {
            tag("tab-Settings").performClick()
            tag("theme").performClick()
            app.onNodeWithText(words(R.string.dark)).performClick()
            app.waitUntil("it's dark", patience) { app.activity.resources.configuration.isNightModeActive }
            await(hasTestTag("language"))
            tag("language").performClick()
            app.onNodeWithText("Español").performScrollTo().performClick()
            await(hasText("Ajustes") and hasTestTag("tab-Settings"))
            // Android's own Settings show the same choice.
            assertEquals("es", context.getSystemService(LocaleManager::class.java).applicationLocales.toLanguageTags())
            app.onNodeWithText(words(R.string.machine_translated_so_some_words_may_be_off)).assertExists()
        } finally {
            app.runOnUiThread { Language.use(null, context); Theme.System.use(context) }
        }
        await(hasText("Settings") and hasTestTag("tab-Settings"))
    }

    @Test fun signsAnotherDeviceOut() {
        val agent = Client.userAgent
        val other = "Other ${System.currentTimeMillis()}"
        val account = runBlocking {
            Client.userAgent = "Aruvi/0 (Android; $other)"
            try { Client(address).signIn(setting("email"), setting("password")) } finally { Client.userAgent = agent }
        }
        tag("tab-Settings").performClick()
        press(R.string.devices)
        await(hasTestTag("device") and hasText(words(R.string.this_device)))
        val before = app.onAllNodesWithTag("device").fetchSemanticsNodes().size
        app.onAllNodesWithContentDescription(words(R.string.sign_out)).onFirst().performClick()
        app.waitUntil("one less", patience) { app.onAllNodesWithTag("device").fetchSemanticsNodes().size == before - 1 }
        assertEquals(ApiError.SignedOut, runCatching { runBlocking { Client(account).storage() } }.exceptionOrNull())
    }

    @Test fun showsStorageAndStopsKeepingSnapshots() {
        tag("tab-Settings").performClick()
        press(R.string.storage)
        await(hasTestTag("snapshots"))
        tag("snapshots").assertIsOn().performClick().assertIsOff()
        back()
        press(R.string.storage)
        await(hasTestTag("snapshots"))
        tag("snapshots").assertIsOff().performClick().assertIsOn()
    }

    @Test fun keepsTheAccountWhenThePasswordIsWrong() {
        tag("tab-Settings").performClick()
        press(R.string.delete_account)
        tag("delete-account").assertIsNotEnabled()
        tag("password").performTextInput("not the password")
        tag("delete-account").performClick()
        await(hasTestTag("problem"))
        app.onNodeWithTag("problem").assertTextEquals(words(R.string.that_isnt_your_current_password))
    }

    /** A green picture, byte by byte: Android reads this format and doesn't write it. */
    private fun bitmap(width: Int, height: Int): ByteArray = ByteBuffer.allocate(54 + width * height * 3).order(ByteOrder.LITTLE_ENDIAN).apply {
        put("BM".toByteArray()).putInt(capacity()).putInt(0).putInt(54)
        putInt(40).putInt(width).putInt(height).putShort(1).putShort(24).putInt(0).putInt(0).putInt(2835).putInt(2835).putInt(0).putInt(0)
        repeat(width * height) { put(byteArrayOf(0x3B, 0x7A, 0x2B)) }
    }.array()
}
