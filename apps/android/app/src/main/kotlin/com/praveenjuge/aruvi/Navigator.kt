package com.praveenjuge.aruvi

import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.core.net.toUri
import com.praveenjuge.aruvi.kit.Item
import com.praveenjuge.aruvi.kit.Place

enum class Tab { Everything, Explore, Add, Settings }

sealed interface Page {
    data class Start(val tab: Tab) : Page
    data class Items(val place: Place) : Page
    data class Read(val id: String) : Page
    enum class Spot : Page { Folders, Tags, Highlights, Shuffle, Activity, Storage, Devices, DeleteAccount }

    val code: String get() = when (this) {
        is Start -> "start:${tab.name}"
        is Items -> "items:${place.code}"
        is Read -> "read:$id"
        is Spot -> "spot:$name"
    }

    companion object {
        fun of(code: String): Page = code.substringAfter(":").let { rest ->
            when (code.substringBefore(":")) {
                "items" -> Items(Place.of(rest))
                "read" -> Read(rest)
                "spot" -> Spot.valueOf(rest)
                else -> Start(Tab.valueOf(rest))
            }
        }
    }
}

/** Where someone is: a stack of pages in each tab. On a wide screen an item at the end of one shows beside the rest. */
class Navigator(tab: Tab = Tab.Everything, stacks: Map<Tab, List<Page>> = emptyMap()) {
    var tab by mutableStateOf(tab); private set
    private val stacks = mutableStateMapOf<Tab, List<Page>>().apply { putAll(stacks) }
    var isWide by mutableStateOf(false)

    val pages: List<Page> get() = stacks[tab] ?: listOf(Page.Start(tab))
    /** The item that's open. */
    val reading: String? get() = (pages.last() as? Page.Read)?.id

    fun go(to: Tab) {
        // Tapping the tab that's open goes back to its first page.
        if (to == tab) stacks[to] = listOf(Page.Start(to))
        tab = to
    }
    fun go(to: Place) { if (to == Place.Fixed.Everything) { tab = Tab.Everything; stacks[tab] = listOf(Page.Start(tab)) } else push(Page.Items(to)) }
    fun go(to: Page.Spot) = push(to)
    private fun push(page: Page) { if (pages.last() != page) stacks[tab] = pages + page }

    /** From a list on a wide screen, what's picked takes the place of what was open. */
    fun read(id: String, fromList: Boolean = false) {
        if (fromList && isWide) close()
        push(Page.Read(id))
    }
    fun back() { if (pages.size > 1) stacks[tab] = pages.dropLast(1) else tab = Tab.Everything }
    fun close() { stacks[tab] = pages.dropLastWhile { it is Page.Read } }

    fun open(item: Item, context: Context) {
        val web = item.webUrl
        if (isWide && reading == item.id) close() else if (!item.isReadable && web != null) visit(web, context) else read(item.id, fromList = true)
    }

    fun visit(url: String, context: Context) {
        runCatching { CustomTabsIntent.Builder().setShareState(CustomTabsIntent.SHARE_STATE_ON).build().launchUrl(context, url.toUri()) }
    }

    /** What to look for, once Everything is there to look in. */
    var search by mutableStateOf<String?>(null)

    fun follow(link: String, context: Context) { val url = link.toUri(); if (url.scheme == ReaderText.SCHEME) enter(url) else visit(link, context) }

    /** `aruvi://item/<id>` is how one note links to another. Any app can open these, so an id has to look like one. */
    fun enter(url: Uri) {
        if (url.scheme != ReaderText.SCHEME) return
        when (url.host) {
            "item" -> url.lastPathSegment?.takeIf { id -> id.all { it.isLetterOrDigit() || it == '-' } }?.let { read(it) }
            "later" -> { tab = Tab.Explore; stacks[tab] = listOf(Page.Start(tab), Page.Items(Place.Fixed.Later)) }
            "add" -> { tab = Tab.Add; stacks[tab] = listOf(Page.Start(tab)) }
            "search" -> { go(Place.Fixed.Everything); search = url.getQueryParameter("q").orEmpty() }
        }
    }

    companion object {
        val saver = listSaver<Navigator, String>(
            save = { all -> listOf(all.tab.name) + all.stacks.flatMap { (tab, pages) -> pages.map { "${tab.name}|${it.code}" } } },
            restore = { all -> Navigator(Tab.valueOf(all.first()), all.drop(1).groupBy({ Tab.valueOf(it.substringBefore("|")) }) { Page.of(it.substringAfter("|")) }) }
        )
    }
}

@Composable fun rememberNavigator(who: String) = rememberSaveable(who, saver = Navigator.saver) { Navigator() }
val LocalStore = compositionLocalOf<Store> { error("Nobody is signed in") }
val LocalNavigator = compositionLocalOf<Navigator> { error("Nowhere to go") }
