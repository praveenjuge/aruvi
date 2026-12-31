package com.praveenjuge.aruvi

import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.graphics.Bitmap
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Rule
import java.io.File

/** Drives the app against a real Aruvi. `test.sh` says which, and who to sign in as. */
abstract class AruviTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()
    private val settings = InstrumentationRegistry.getArguments()
    protected val context: Context get() = InstrumentationRegistry.getInstrumentation().targetContext
    protected fun words(id: Int, vararg with: Any) = app.activity.getString(id, *with)
    protected fun setting(name: String) = settings.getString(name) ?: error("Run test.sh, which gives $name")

    /** As long as a slow machine may need. Only a test that fails takes it all. */
    protected val patience = 60_000L
    protected fun await(what: SemanticsMatcher, time: Long = patience) { app.waitUntil("$what", time) { app.onAllNodes(what).fetchSemanticsNodes(atLeastOneRootRequired = false).isNotEmpty() } }
    protected fun awaitGone(what: SemanticsMatcher) { app.waitUntil("no $what", patience) { app.onAllNodes(what).fetchSemanticsNodes(atLeastOneRootRequired = false).isEmpty() } }
    protected fun tag(tag: String) = app.onNodeWithTag(tag)
    protected fun item(title: String) = hasTestTag("item") and SemanticsMatcher("is called $title") { node ->
        node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { it.startsWith(title) }
    }

    /** Presses a row, scrolled to first. */
    protected fun press(id: Int) = app.onAllNodesWithText(words(id)).onFirst().performScrollTo().performClick()

    /** The phone's own way back, which also closes a menu. */
    protected fun back() { app.waitForIdle(); InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(KeyEvent.KEYCODE_BACK) }

    /** Presses something that isn't the app's own, such as Android's menu for selected text, which [bring] brings up. */
    protected fun pressOutside(name: String, bring: () -> Unit) {
        val phone = InstrumentationRegistry.getInstrumentation().uiAutomation
        phone.serviceInfo = phone.serviceInfo.apply { flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS }
        fun press(): Boolean {
            val found = phone.windows.firstNotNullOfOrNull { window -> window.root?.findAccessibilityNodeInfosByText(name)?.firstOrNull { it.text?.toString() == name || it.contentDescription?.toString() == name } }
            return generateSequence(found) { it.parent }.firstOrNull { it.isClickable }?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
        }
        // What's selected may be let go when a picture arrives and the text is drawn again.
        repeat(4) {
            bring()
            if (runCatching { app.waitUntil("$name outside", 15_000, ::press) }.isSuccess) return
        }
        error("$name never came up")
    }

    protected fun isSignedOut(): Boolean {
        app.waitUntil(patience) { app.onAllNodesWithTag("address").fetchSemanticsNodes().isNotEmpty() || app.onAllNodesWithTag("items").fetchSemanticsNodes().isNotEmpty() }
        return app.onAllNodesWithTag("items").fetchSemanticsNodes().isEmpty()
    }

    protected fun signOut() {
        tag("tab-Settings").performClick()
        app.onNodeWithText(words(R.string.sign_out)).performScrollTo().performClick()
        tag("confirm").performClick()
        await(hasTestTag("address"))
    }

    protected val address get() = setting("address")
    protected fun signIn(at: String = address) {
        if (isSignedOut()) {
            // Google and Apple both want the privacy policy in the app.
            tag("privacy").assertExists()
            tag("address").performTextReplacement(at)
            picture("sign-in-address")
            tag("go").performClick()
            await(hasTestTag("password"))
            tag("email").performTextReplacement(setting("email"))
            picture("sign-in-password")
            tag("password").performTextInput(setting("password"))
            tag("go").performClick()
        }
        await(hasTestTag("item"))
        // The tabs come back once the keyboard has gone.
        await(hasTestTag("tab-Add"))
    }

    /** TalkBack needs a name for everything that can be pressed, and a finger needs 48 dp of it. */
    private fun checkControls(page: String) {
        app.waitForIdle()
        val wrong = app.onAllNodes(hasClickAction()).fetchSemanticsNodes(atLeastOneRootRequired = false).mapNotNull { node ->
            val says = node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + listOfNotNull(node.config.getOrNull(SemanticsProperties.EditableText)?.text)
            val least = with(node.layoutInfo.density) { 47.5.dp.toPx() }
            val touch = node.touchBoundsInRoot
            // One that's scrolled half out of sight is as small as what's left of it.
            val isWhole = node.boundsInRoot.size == node.size.toSize()
            if (says.all { it.isBlank() }) "nameless at ${node.boundsInRoot}" else if (isWhole && (touch.width < least || touch.height < least)) "${says.first()} is ${touch.size}" else null
        }
        assertEquals("On $page", emptyList<String>(), wrong)
    }

    /** Keeps what's on screen, when pictures were asked for. */
    protected fun picture(name: String, settle: Long = 900) {
        checkControls(name)
        if (settings.getString("pictures") != "yes") return
        app.waitForIdle()
        Thread.sleep(settle)
        // The page draws what came meanwhile only when the test lets it.
        app.waitForIdle()
        Thread.sleep(200)
        val shot = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot() ?: return
        File(context.getExternalFilesDir(null), "$name.png").outputStream().use { shot.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
