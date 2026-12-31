package com.praveenjuge.aruvi

import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.compose.ui.test.*
import androidx.core.net.toUri
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The ways in that aren't the app's own pages: links, shortcuts, the tile and the widget. */
class OutsideTests : AruviTest() {
    @Before fun start() = signIn()

    private fun open(address: String) = app.runOnUiThread {
        app.activity.startActivity(Intent(Intent.ACTION_VIEW, address.toUri(), context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
    }

    @Test fun opensWhatALinkOrAShortcutNames() {
        open("aruvi://later")
        await(hasText(words(R.string.search_x, words(R.string.read_later))) or hasContentDescription(words(R.string.search_x, words(R.string.read_later))))
        open("aruvi://add")
        await(hasTestTag("new"))
        open("aruvi://search?q=dal")
        await(item("Weeknight dal"))
        awaitGone(item("Effect docs"))
        tag("search").assertIsFocused().assertTextEquals("dal")
        tag("leave-search").performClick()
        // Any app can send these, so what isn't an id goes nowhere.
        open("aruvi://item/..%2F..%2Fme")
        await(hasTestTag("items"))
    }

    /** With a keyboard, Android gives the first thing that takes it the focus, and search opens when it has it. */
    @Test fun opensOnTheLibraryWithAKeyboardToo() {
        await(hasTestTag("items"))
        // What Android does for a window when there's a keyboard.
        assertTrue(app.runOnUiThread { app.activity.findViewById<View>(android.R.id.content).requestFocus(View.FOCUS_DOWN) })
        app.waitForIdle()
        tag("search").assertIsNotFocused()
    }

    private fun paste(text: String) {
        app.runOnUiThread { context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", text)) }
        context.startActivity(Intent(context, PasteActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    @Test fun savesACopiedLinkAndNothingElse() {
        paste("hunter2 is not a link")
        await(hasText(words(R.string.copy_a_link_first)))
        back()
        awaitGone(hasText(words(R.string.copy_a_link_first)))
        val link = "https://example.com/copied-${System.currentTimeMillis()}"
        paste("Look: $link")
        await(hasTestTag("shared"))
        app.onAllNodesWithText(link).onFirst().assertExists()
        tag("undo").performClick()
        awaitGone(hasTestTag("shared"))
    }

    private fun View.all(): Sequence<View> = sequenceOf(this) + ((this as? ViewGroup)?.let { group -> (0 until group.childCount).asSequence().flatMap { group.getChildAt(it).all() } } ?: emptySequence())

    @Test fun showsReadLaterOnTheHomeScreen() {
        val phone = InstrumentationRegistry.getInstrumentation().uiAutomation
        phone.executeShellCommand("appwidget grantbind --package ${context.packageName}").close()
        val host = AppWidgetHost(context, 7)
        val id = host.allocateAppWidgetId()
        val widgets = AppWidgetManager.getInstance(context)
        try {
            val name = ComponentName(context, ReadLaterReceiver::class.java)
            app.waitUntil("the widget is let in", patience) { widgets.bindAppWidgetIdIfAllowed(id, name) }
            lateinit var view: View
            app.runOnUiThread {
                host.startListening()
                view = host.createView(context, id, widgets.getAppWidgetInfo(id))
                val scale = app.activity.resources.displayMetrics.density
                app.activity.addContentView(view, FrameLayout.LayoutParams((340 * scale).toInt(), (280 * scale).toInt(), android.view.Gravity.CENTER))
            }
            fun says() = app.runOnUiThread { view.all().filterIsInstance<TextView>().map { it.text.toString() }.toList() }
            app.waitUntil("the widget has its items", patience) { "Effect docs" in says() }
            assertTrue(words(R.string.read_later) in says())
            picture("widget")
            app.runOnUiThread { (view.parent as ViewGroup).removeView(view) }
        } finally {
            host.deleteAppWidgetId(id)
            app.runOnUiThread { host.stopListening() }
        }
    }
}
