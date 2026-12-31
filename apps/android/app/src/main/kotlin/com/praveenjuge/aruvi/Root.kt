package com.praveenjuge.aruvi

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.ui.NavDisplay
import com.praveenjuge.aruvi.kit.Place
import kotlinx.coroutines.withTimeoutOrNull

@Composable fun Root(session: Session) = Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
    val store = session.store
    if (store == null) SignIn(session) else key(store) {
        CompositionLocalProvider(LocalStore provides store) { Library(session, store) }
    }
}

private val Tab.icon get() = when (this) { Tab.Everything -> Symbols.everything; Tab.Explore -> Symbols.explore; Tab.Add -> Symbols.add; Tab.Settings -> Symbols.settings }
private val Tab.label get() = when (this) { Tab.Everything -> R.string.everything; Tab.Explore -> R.string.explore; Tab.Add -> R.string.add; Tab.Settings -> R.string.settings }

@OptIn(ExperimentalLayoutApi::class)
@Composable private fun Library(session: Session, store: Store) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val navigator = rememberNavigator(store.account.origin + store.account.email)
    var isSigningIn by remember { mutableStateOf(false) }
    LaunchedEffect(session.door) { session.door?.let(navigator::enter); session.door = null }
    LaunchedEffect(store) { owner.repeatOnLifecycle(Lifecycle.State.STARTED) { store.run(context) } }
    CompositionLocalProvider(LocalNavigator provides navigator) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val hasRail = maxWidth >= 600.dp
            navigator.isWide = maxWidth >= 840.dp
            Row {
                if (hasRail) Rail(navigator)
                Column(Modifier.weight(1f)) {
                    Box(Modifier.weight(1f)) {
                        if (navigator.isWide) Beside(session, navigator) { isSigningIn = true } else Pages(session, navigator, navigator.pages) { isSigningIn = true }
                        Messages(store, Modifier.align(Alignment.BottomCenter).then(if (navigator.reading != null || hasRail) Modifier.navigationBarsPadding() else Modifier))
                    }
                    // While someone types, the room goes to what they look for.
                    if (!hasRail && navigator.reading == null && !WindowInsets.isImeVisible) Bar(navigator)
                }
            }
        }
    }
    if (isSigningIn) Dialog({ isSigningIn = false }, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { SignIn(session, store.account) { isSigningIn = false } }
    }
}

/** Four names beside each other have no room to grow with the largest text. Their icons say it too. */
@Composable private fun SteadyText(content: @Composable () -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.2f)), content)
}

@Composable private fun Bar(navigator: Navigator) = SteadyText { NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
    for (tab in Tab.entries) NavigationBarItem(navigator.tab == tab, { navigator.go(tab) }, { Symbol(tab.icon) }, Modifier.testTag("tab-${tab.name}"),
        label = { Text(stringResource(tab.label), maxLines = 1) },
        colors = NavigationBarItemDefaults.colors(selectedIconColor = MaterialTheme.colorScheme.onSecondaryContainer, selectedTextColor = MaterialTheme.colorScheme.primary))
} }

@Composable private fun Rail(navigator: Navigator) = SteadyText { NavigationRail(containerColor = MaterialTheme.colorScheme.background) {
    Spacer(Modifier.height(12.dp))
    for (tab in Tab.entries) NavigationRailItem(navigator.tab == tab, { navigator.go(tab) }, { Symbol(tab.icon) }, Modifier.testTag("tab-${tab.name}").padding(vertical = 4.dp),
        label = { Text(stringResource(tab.label), maxLines = 1) },
        colors = NavigationRailItemDefaults.colors(selectedIconColor = MaterialTheme.colorScheme.onSecondaryContainer, selectedTextColor = MaterialTheme.colorScheme.primary))
} }

/** The pages of the open tab. Each tab keeps its own, with where they were scrolled. */
@Composable private fun Pages(session: Session, navigator: Navigator, pages: List<Page>, signIn: () -> Unit) {
    BackHandler(pages.size == 1 && navigator.tab != Tab.Everything) { navigator.back() }
    rememberSaveableStateHolder().SaveableStateProvider(navigator.tab) {
        NavDisplay(pages, Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background), onBack = { navigator.back() }) { page ->
            NavEntry(page, page.code) {
                when (page) {
                    is Page.Start -> when (page.tab) {
                        Tab.Everything -> LibraryPage(Place.Fixed.Everything, signIn)
                        Tab.Explore -> ExplorePage()
                        Tab.Add -> AddPage()
                        Tab.Settings -> SettingsPage(session)
                    }
                    is Page.Items -> LibraryPage(page.place, signIn)
                    is Page.Read -> ReadPage(page.id)
                    Page.Spot.Folders -> FoldersPage()
                    Page.Spot.Tags -> TagsPage()
                    Page.Spot.Highlights -> HighlightsPage()
                    Page.Spot.Shuffle -> ShufflePage()
                    Page.Spot.Activity -> ActivityPage()
                    Page.Spot.Storage -> StoragePage()
                    Page.Spot.Devices -> DevicesPage()
                    Page.Spot.DeleteAccount -> DeleteAccountPage(session)
                }
            }
        }
    }
}

/** A wide screen shows an open item beside its list. Until one is picked, the list has all the room. */
@Composable private fun Beside(session: Session, navigator: Navigator, signIn: () -> Unit) = BoxWithConstraints { val maxWidth = maxWidth; Row {
    val reading = navigator.reading
    BackHandler(reading != null) { navigator.back() }
    Box(if (reading == null) Modifier.weight(1f) else Modifier.width(if (maxWidth < 920.dp) 320.dp else 380.dp)) { Pages(session, navigator, navigator.pages.dropLastWhile { it is Page.Read }, signIn) }
    if (reading != null) Box(Modifier.weight(1f)) { key(reading) { ReadPage(reading) } }
} }

/** What just happened, for three seconds, or five when it can be taken back. */
@Composable private fun Messages(store: Store, modifier: Modifier) {
    val host = remember { SnackbarHostState() }
    val context = LocalContext.current
    val patience = LocalAccessibilityManager.current
    val undo = stringResource(R.string.undo)
    val toast = store.toast
    LaunchedEffect(toast) {
        if (toast == null) return@LaunchedEffect
        val time = if (toast.undo == null) 3000L else 5000L
        val result = withTimeoutOrNull(patience?.calculateRecommendedTimeoutMillis(time, containsText = true, containsControls = toast.undo != null) ?: time) {
            host.showSnackbar(toast.words.text(context), undo.takeIf { toast.undo != null }, duration = SnackbarDuration.Indefinite)
        }
        if (store.toast === toast) store.toast = null
        if (result == SnackbarResult.ActionPerformed) toast.undo?.invoke()
    }
    SnackbarHost(host, modifier)
}
