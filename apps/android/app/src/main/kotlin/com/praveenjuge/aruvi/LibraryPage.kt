package com.praveenjuge.aruvi

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusTarget
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import com.praveenjuge.aruvi.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Grid or list, in every place that lists items, and kept for next time. */
object LayoutChoice {
    private const val KEY = "list"
    private var isList by mutableStateOf<Boolean?>(null)
    private fun settings(context: Context) = context.getSharedPreferences("look", Context.MODE_PRIVATE)
    fun isList(context: Context) = isList ?: settings(context).getBoolean(KEY, false).also { isList = it }
    fun set(list: Boolean, context: Context) { isList = list; settings(context).edit { putBoolean(KEY, list) } }
}

/** The items of one place, as a grid or a list, with a search of it on top. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun LibraryPage(place: Place, signIn: () -> Unit) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val title = place.title(store.folders)
    var text by rememberSaveable { mutableStateOf("") }
    var settled by remember { mutableStateOf(text.trim()) }
    var type by rememberSaveable { mutableStateOf<ItemType?>(null) }
    var statuses by rememberSaveable { mutableStateOf(listOf<Narrowing.Status>()) }
    var sort by rememberSaveable { mutableStateOf<ItemSort?>(null) }
    val typed = text.trim()
    LaunchedEffect(typed) { if (settled.isNotEmpty() && typed.isNotEmpty()) delay(250); settled = typed }
    val context = LocalContext.current
    val narrowing = Narrowing(type, statuses.toSet())
    val query = ItemQuery(place, narrowing, if (typed.isEmpty()) "" else settled.ifEmpty { typed }, sort)

    var isFocused by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val field = remember { FocusRequester() }
    if (place == Place.Fixed.Everything) LaunchedEffect(navigator.search) { navigator.search?.let { text = it; navigator.search = null; field.requestFocus() } }
    val leaveSearch = { text = ""; focus.clearFocus() }
    BackHandler(isFocused || text.isNotEmpty()) { leaveSearch() }

    Column(Modifier.fillMaxSize()) {
        // With a keyboard, Android gives the focus to the first thing that takes it, and search would open by itself.
        Spacer(Modifier.size(1.dp).focusTarget())
        if (place != Place.Fixed.Everything) PageBar(title, navigator::back) { PlaceMenu(place) } else Spacer(Modifier.statusBarsPadding().height(8.dp))
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            SearchField(text, { text = it }, if (place == Place.Fixed.Everything) stringResource(R.string.search_your_library) else stringResource(R.string.search_x, title),
                Modifier.weight(1f).focusRequester(field).onFocusChanged { isFocused = it.hasFocus }, leave = leaveSearch.takeIf { isFocused || text.isNotEmpty() }) { RecentSearches.add(typed, context) }
            ViewMenu(sort) { sort = it }
        }
        Status(typed.isNotEmpty(), signIn)
        // What's found has its own scroll, so clearing the search comes back to where the place was.
        val state = if (typed.isEmpty()) rememberLazyGridState() else remember(query) { LazyGridState() }
        val recent = RecentSearches.all(context)
        if (isFocused && typed.isEmpty() && place == Place.Fixed.Everything && (recent.isNotEmpty() || store.folders.isNotEmpty() || store.tags.isNotEmpty())) Suggestions(recent) { text = it }
        else Items(query, state, pills = {
            Pills(place, narrowing) { type = it.type; statuses = it.statuses.toList() }
        }, empty = { Empty(place, isNarrowed = !narrowing.isEmpty, isSearching = typed.isNotEmpty()) })
    }
}

/** What can be done to the whole place. */
@Composable private fun PlaceMenu(place: Place) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    if (place == Place.Fixed.Trash) {
        var isAsking by remember { mutableStateOf(false) }
        IconAction(Symbols.trash, R.string.empty_trash, Modifier.testTag("empty-trash"), MaterialTheme.colorScheme.error) { isAsking = true }
        if (isAsking) Ask(R.string.empty_trash_question, stringResource(R.string.everything_in_it_goes_for_good_this_cant_be), R.string.empty_trash, { isAsking = false }) { store.make(Change.EmptyTrash) }
    }
    val folder = (place as? Place.InFolder)?.let { here -> store.folders.firstOrNull { it.id == here.id } } ?: return
    val dialogs = folderDialogs()
    Box {
        var hasMenu by remember { mutableStateOf(false) }
        IconAction(Symbols.more, R.string.item_actions) { hasMenu = true }
        FolderMenu(folder, dialogs, hasMenu, { hasMenu = false }) { navigator.back() }
    }
}

/** The last few searches made on this device. */
object RecentSearches {
    private const val KEY = "searches"
    private var known by mutableStateOf<List<String>?>(null)
    private fun settings(context: Context) = context.getSharedPreferences("look", Context.MODE_PRIVATE)
    fun all(context: Context) = known ?: settings(context).getString(KEY, "").orEmpty().lines().filter { it.isNotEmpty() }.also { known = it }
    fun add(search: String, context: Context) {
        if (search.isEmpty()) return
        val new = (listOf(search) + all(context).filterNot { it.equals(search, ignoreCase = true) }).take(6)
        known = new
        settings(context).edit { putString(KEY, new.joinToString("\n")) }
    }
    fun forget(context: Context) { known = emptyList(); settings(context).edit { remove(KEY) } }
}

/** What can be picked before anything is typed. */
@Composable private fun Suggestions(recent: List<String>, pick: (String) -> Unit) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    Boxes(Modifier.padding(top = 8.dp).imePadding().testTag("suggestions")) {
        if (recent.isNotEmpty()) Boxed(stringResource(R.string.recent)) { for (search in recent) BoxRow(search, Symbols.clock) { pick(search) } }
        if (store.folders.isNotEmpty()) Boxed(stringResource(R.string.folders)) {
            for (folder in store.folders.sortedByDescending { it.itemCount }.take(4)) BoxRow(folder.name, if (folder.isSmart) Symbols.folderSearch else Symbols.folder, tint = Tone.ofFolder(folder.id).color) { navigator.go(Place.InFolder(folder.id)) }
        }
        if (store.tags.isNotEmpty()) Boxed(stringResource(R.string.tags)) {
            for (tag in store.tags.sortedByDescending { it.count }.take(4)) BoxRow(tag.name, Symbols.tag) { navigator.go(Place.Tagged(tag.name)) }
        }
    }
}

/** A field to find something with. `leave`, when there's something to leave, is its way back. */
@Composable fun SearchField(text: String, onChange: (String) -> Unit, prompt: String, modifier: Modifier, tag: String = "search", leave: (() -> Unit)? = null, search: () -> Unit = {}) {
    val focus = LocalFocusManager.current
    BasicTextField(
        text, onChange, modifier.testTag(tag).semantics { contentDescription = prompt }, singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface), cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search), keyboardActions = KeyboardActions { search(); focus.clearFocus() }
    ) { field ->
        Row(Modifier.clip(CircleShape).background(Shade.card).heightIn(min = 52.dp).padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (leave != null) IconAction(Symbols.back, R.string.back, Modifier.testTag("leave-search"), onClick = leave)
            else Box(Modifier.size(48.dp), Alignment.Center) { Symbol(Symbols.search, tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 20.dp) }
            Box(Modifier.weight(1f)) {
                if (text.isEmpty()) Text(prompt, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                field()
            }
            if (text.isNotEmpty()) IconAction(Symbols.close, R.string.clear) { onChange("") } else Spacer(Modifier.width(16.dp))
        }
    }
}

private val sorts get() = listOf(
    Triple(null, R.string.newest, Symbols.newest), Triple(ItemSort.Oldest, R.string.oldest, Symbols.oldest), Triple(ItemSort.Title, R.string.title, Symbols.title),
    Triple(ItemSort.Site, R.string.site, Symbols.site), Triple(ItemSort.Updated, R.string.recently_changed, Symbols.pencil)
)

@Composable private fun ViewMenu(sort: ItemSort?, pick: (ItemSort?) -> Unit) = Box {
    val context = LocalContext.current
    val isList = LayoutChoice.isList(context)
    var isOpen by remember { mutableStateOf(false) }
    IconAction(Symbols.sliders, R.string.view, Modifier.testTag("view")) { isOpen = true }
    AppMenu(isOpen, { isOpen = false }) {
        MenuRow(R.string.grid, Symbols.grid, !isList) { LayoutChoice.set(false, context); isOpen = false }
        MenuRow(R.string.list, Symbols.list, isList) { LayoutChoice.set(true, context); isOpen = false }
        HorizontalDivider()
        for ((value, name, icon) in sorts) MenuRow(name, icon, sort == value) { pick(value); isOpen = false }
    }
}

/** What narrows a list, in one row under the search field. */
@Composable private fun Pills(place: Place, narrowing: Narrowing, change: (Narrowing) -> Unit) =
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
        Pill(R.string.all, Symbols.everything, narrowing.isEmpty, "all") { change(Narrowing()) }
        for (type in ItemType.known) Pill(type.plural, type.icon, narrowing.type == type, type.name) { change(narrowing.copy(type = type.takeIf { narrowing.type != type })) }
        // The pages of one status, and what's put away, can't be narrowed by another.
        if (place is Place.InFolder || place is Place.Tagged || place in listOf(Place.Fixed.Everything, Place.Fixed.Untagged, Place.Fixed.Unfiled)) {
            for (status in Narrowing.Status.entries) {
                val isOn = status in narrowing.statuses
                Pill(status.label, status.icon, isOn, status.name) { change(narrowing.copy(statuses = if (isOn) narrowing.statuses - status else narrowing.statuses + status)) }
            }
        }
    }

private val Narrowing.Status.label get() = when (this) {
    Narrowing.Status.Later -> R.string.read_later; Narrowing.Status.Pinned -> R.string.pinned
    Narrowing.Status.Highlighted -> R.string.highlighted; Narrowing.Status.Reminder -> R.string.with_a_reminder
}
private val Narrowing.Status.icon get() = when (this) {
    Narrowing.Status.Later -> Symbols.later; Narrowing.Status.Pinned -> Symbols.pin
    Narrowing.Status.Highlighted -> Symbols.highlighter; Narrowing.Status.Reminder -> Symbols.clock
}

@Composable private fun Pill(name: Int, icon: ImageVector, isOn: Boolean, tag: String, onClick: () -> Unit) = FilterChip(
    isOn, onClick, { Text(stringResource(name)) }, Modifier.testTag("pill-$tag"), leadingIcon = { Symbol(icon, size = 18.dp) }, shape = CircleShape, border = null,
    colors = FilterChipDefaults.filterChipColors(
        containerColor = Shade.card, labelColor = MaterialTheme.colorScheme.onSurface, iconColor = MaterialTheme.colorScheme.onSurfaceVariant,
        selectedContainerColor = Shade.selected, selectedLabelColor = Shade.onSelected, selectedLeadingIconColor = Shade.onSelected
    )
)

/** Says when the device is offline, and when it's time to sign in again. */
@Composable private fun Status(isSearching: Boolean, signIn: () -> Unit) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    @Composable fun line(text: String, icon: ImageVector, act: (() -> Unit)? = null) = Row(
        Modifier.padding(start = 16.dp, top = 8.dp, end = 16.dp).clip(CircleShape).background(MaterialTheme.colorScheme.secondaryContainer)
            .then(if (act == null) Modifier else Modifier.clickable(onClick = act).heightIn(min = 48.dp)).padding(horizontal = 14.dp, vertical = 8.dp).testTag("status"),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically
    ) {
        Symbol(icon, size = 18.dp, tint = MaterialTheme.colorScheme.onSecondaryContainer)
        Text(text, color = MaterialTheme.colorScheme.onSecondaryContainer, style = MaterialTheme.typography.labelLarge)
    }
    when {
        store.needsSignIn -> line(stringResource(R.string.sign_in_again_to_go_on), Symbols.user, signIn)
        store.isOffline && isSearching -> line(stringResource(R.string.offline_searching_whats_on_this_device), Symbols.offline)
        store.isOffline -> line(if (store.waiting.isEmpty()) stringResource(R.string.youre_offline) else pluralStringResource(R.plurals.offline_x_changes_wait_to_be_sent, store.waiting.size, store.waiting.size), Symbols.offline)
        store.failures.isNotEmpty() -> line(pluralStringResource(R.plurals.x_saves_didnt_go_through, store.failures.size, store.failures.size), Symbols.info) { navigator.go(Tab.Settings) }
    }
}

/** A list of items that loads more as it's scrolled, wherever its query comes from. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Items(query: ItemQuery, state: LazyGridState, pills: @Composable () -> Unit, empty: @Composable () -> Unit) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val scope = rememberCoroutineScope()
    val isList = LayoutChoice.isList(LocalContext.current)
    LaunchedEffect(query) { store.show(query) }
    val list = store.lists[query]
    val items = list?.ids.orEmpty().mapNotNull { store.items[it] }
    val isAtEnd by remember(state) { derivedStateOf { (state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= state.layoutInfo.totalItemsCount - 6 } }
    LaunchedEffect(isAtEnd, list?.nextOffset) { if (isAtEnd) store.loadMore(query) }
    var isRefreshing by remember { mutableStateOf(false) }
    val whole: LazyGridItemSpanScope.() -> GridItemSpan = { GridItemSpan(maxLineSpan) }
    val gap = if (isList) 0.dp else 12.dp
    val side = if (isList) 0.dp else 16.dp
    PullToRefreshBox(isRefreshing, { scope.launch { isRefreshing = true; try { store.sync() } finally { isRefreshing = false } } }, Modifier.fillMaxSize()) {
        LazyVerticalGrid(
            when {
                isList || isLargeText -> GridCells.Fixed(1)
                else -> GridCells.Adaptive(156.dp)
            },
            Modifier.fillMaxSize().testTag("items"), state, PaddingValues(side, 4.dp, side, 16.dp),
            verticalArrangement = Arrangement.spacedBy(gap), horizontalArrangement = Arrangement.spacedBy(gap)
        ) {
            item(key = "pills", span = whole) { Box(Modifier.outset(side)) { pills() } }
            if (items.isEmpty()) item(key = "empty", span = whole) {
                val problem = list?.problem
                when {
                    list == null || list.isLoading && !list.isFresh -> Box(Modifier.fillMaxWidth().padding(top = 96.dp), Alignment.Center) { CircularProgressIndicator() }
                    problem != null -> Nothing(Symbols.offline, stringResource(if (store.isOffline) R.string.youre_offline else R.string.something_went_wrong), text = problem.words.text()) {
                        Button({ scope.launch { store.sync() } }) { Text(stringResource(R.string.try_again)) }
                    }
                    else -> empty()
                }
            }
            itemsIndexed(items, { _, item -> store.firstId(item.id) }) { index, item ->
                val isOpen = navigator.isWide && navigator.reading == item.id
                if (isList) ItemRow(item, isOpen, Modifier.animateItem()) else ItemCard(item, isOpen, Modifier.animateItem())
            }
            if (list?.nextOffset != null) item(key = "more", span = whole) { Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { CircularProgressIndicator() } }
        }
    }
}

/** Takes in the room at the sides of a grid, so the pills scroll to the edge of the screen. */
private fun Modifier.outset(side: Dp) = layout { content, room ->
    val more = side.roundToPx()
    val placed = content.measure(room.copy(minWidth = 0, maxWidth = room.maxWidth + more * 2))
    layout(room.maxWidth, placed.height) { placed.placeRelative(-more, 0) }
}

@Composable private fun Empty(place: Place, isNarrowed: Boolean, isSearching: Boolean) {
    val navigator = LocalNavigator.current
    if (isSearching) Nothing(Symbols.search, stringResource(R.string.no_matches), text = stringResource(R.string.try_fewer_words_or_filters))
    else if (isNarrowed || place is Place.Tagged) Nothing(Symbols.search, stringResource(R.string.no_matches))
    else when (place) {
        Place.Fixed.Everything -> Nothing(Symbols.everything, stringResource(R.string.nothing_saved_yet), text = stringResource(R.string.save_a_link_here_or_share_one_from_another)) {
            Button({ navigator.go(Tab.Add) }) { Text(stringResource(R.string.add)) }
        }
        Place.Fixed.Later -> Nothing(Symbols.later, stringResource(R.string.nothing_to_read), text = stringResource(R.string.things_you_save_for_later_show_here))
        Place.Fixed.Pinned -> Nothing(Symbols.pin, stringResource(R.string.nothing_pinned), text = stringResource(R.string.pin_the_things_you_come_back_to))
        Place.Fixed.Reminders -> Nothing(Symbols.clock, stringResource(R.string.no_reminders), text = stringResource(R.string.set_one_from_an_items_details))
        Place.Fixed.Archive -> Nothing(Symbols.archive, stringResource(R.string.nothing_archived))
        Place.Fixed.Trash -> Nothing(Symbols.trash, stringResource(R.string.trash_is_empty))
        is Place.InFolder -> Nothing(Symbols.folder, stringResource(R.string.empty_folder))
        else -> Nothing(Symbols.check, stringResource(R.string.all_caught_up))
    }
}
