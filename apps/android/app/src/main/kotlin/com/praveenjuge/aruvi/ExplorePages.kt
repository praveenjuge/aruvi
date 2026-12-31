package com.praveenjuge.aruvi

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.*
import kotlinx.coroutines.launch

/** The rest of the library. */
@Composable fun ExplorePage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val dialogs = folderDialogs()
    val green = MaterialTheme.colorScheme.primary
    LaunchedEffect(Unit) { store.loadCounts() }
    @Composable fun row(place: Place.Fixed, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant) = BoxRow(stringResource(place.label), place.icon, tint = tint, count = store.counts[place] ?: 0) { navigator.go(place) }
    @Composable fun all(spot: Page.Spot) = TitleAction(R.string.see_all, Modifier.testTag("all-${spot.name}")) { navigator.go(spot) }
    BoxesPage(stringResource(R.string.explore)) {
        Boxed {
            row(Place.Fixed.Later, green)
            row(Place.Fixed.Pinned, green)
            BoxRow(stringResource(R.string.highlights), Symbols.highlighter, tint = green) { navigator.go(Page.Spot.Highlights) }
            row(Place.Fixed.Reminders, green)
            BoxRow(stringResource(R.string.shuffle), Symbols.shuffle, tint = green) { navigator.go(Page.Spot.Shuffle) }
        }
        Boxed(stringResource(R.string.folders), { all(Page.Spot.Folders) }) {
            for (folder in store.folders.sortedByDescending { it.itemCount }.take(5)) FolderRowView(folder, dialogs)
            if (store.folders.isEmpty()) BoxRow(stringResource(R.string.new_folder), Symbols.folderPlus, tint = green) { dialogs.naming = Naming.New(null) }
        }
        if (store.tags.isNotEmpty()) Boxed(stringResource(R.string.tags), { all(Page.Spot.Tags) }) {
            for (tag in store.tags.sortedByDescending { it.count }.take(5)) BoxRow(tag.name, Symbols.tag, count = tag.count) { navigator.go(Place.Tagged(tag.name)) }
        }
        Boxed(stringResource(R.string.to_sort_out)) { for (place in Place.loose) row(place) }
        Boxed { BoxRow(stringResource(R.string.activity), Symbols.activity) { navigator.go(Page.Spot.Activity) }; row(Place.Fixed.Archive); row(Place.Fixed.Trash) }
    }
}

// Folders

sealed interface Naming {
    data class New(val parent: String?) : Naming
    data class Rename(val folder: Folder) : Naming
}

/** What's being asked about a folder. */
class FolderDialogs {
    var naming by mutableStateOf<Naming?>(null)
    var moving by mutableStateOf<Folder?>(null)
}

@Composable fun folderDialogs(): FolderDialogs {
    val store = LocalStore.current
    val dialogs = remember { FolderDialogs() }
    when (val naming = dialogs.naming) {
        is Naming.New -> AskName(R.string.new_folder, R.string.folder_name, close = { dialogs.naming = null }) { store.makeFolder(it, naming.parent) }
        is Naming.Rename -> AskName(R.string.rename_folder, R.string.folder_name, naming.folder.name, close = { dialogs.naming = null }) {
            store.make(Change.RenameFolder(naming.folder.id, it), Words(R.string.renamed_to_x, listOf(it)))
        }
        null -> Unit
    }
    dialogs.moving?.let { folder ->
        FolderChooser(store.folders, folder.parentId, store.folders.inside(folder.id), R.string.at_the_top, close = { dialogs.moving = null }) { parent ->
            if (parent != folder.parentId) store.make(Change.MoveFolder(folder.id, parent), Words(R.string.moved_x, listOf(folder.name)))
        }
    }
    return dialogs
}

/** Everything that can be done to a folder. */
@Composable fun FolderMenu(folder: Folder, dialogs: FolderDialogs, isOpen: Boolean, close: () -> Unit, deleted: () -> Unit = {}) {
    val store = LocalStore.current
    AppMenu(isOpen, close) {
        MenuRow(R.string.rename, Symbols.pencil) { close(); dialogs.naming = Naming.Rename(folder) }
        MenuRow(R.string.move, Symbols.folders) { close(); dialogs.moving = folder }
        if (!folder.isSmart) MenuRow(R.string.new_folder_inside, Symbols.folderPlus) { close(); dialogs.naming = Naming.New(folder.id) }
        MenuRow(R.string.delete_folder, Symbols.trash, tint = MaterialTheme.colorScheme.error) {
            close()
            deleted()
            store.make(Change.DeleteFolder(folder.id), Words(R.string.deleted_x_its_items_stay, listOf(folder.name)))
        }
    }
}

@Composable private fun FolderRowView(folder: Folder, dialogs: FolderDialogs, depth: Int = 0, hasButton: Boolean = false) = Box {
    val navigator = LocalNavigator.current
    var hasMenu by remember { mutableStateOf(false) }
    BoxRow(folder.name, if (folder.isSmart) Symbols.folderSearch else Symbols.folder, Modifier.testTag("folder-row"), Tone.ofFolder(folder.id).color, folder.itemCount, depth = depth, onLongClick = { hasMenu = true },
        end = { if (hasButton) MoreButton { hasMenu = true } }) { navigator.go(Place.InFolder(folder.id)) }
    Box(Modifier.align(Alignment.BottomEnd)) { FolderMenu(folder, dialogs, hasMenu, { hasMenu = false }) }
}

@Composable private fun MoreButton(open: () -> Unit) = IconAction(Symbols.more, R.string.item_actions, Modifier.offset(x = 12.dp), MaterialTheme.colorScheme.onSurfaceVariant, onClick = open)

/** A page of rows with a search of them on top. */
@Composable private fun FindPage(title: String, prompt: Int, actions: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.(typed: String) -> Unit) {
    val navigator = LocalNavigator.current
    var text by remember { mutableStateOf("") }
    BoxesPage(title, navigator::back, actions) {
        SearchField(text, { text = it }, stringResource(prompt), Modifier, "find")
        content(text.trim())
    }
}

@Composable fun FoldersPage() {
    val store = LocalStore.current
    val dialogs = folderDialogs()
    FindPage(stringResource(R.string.folders), R.string.find_a_folder, { IconAction(Symbols.folderPlus, R.string.new_folder, Modifier.testTag("new-folder")) { dialogs.naming = Naming.New(null) } }) { typed ->
        val rows = store.folders.tree().filter { typed.isEmpty() || it.folder.name.contains(typed, ignoreCase = true) }
        if (store.folders.isEmpty()) Nothing(Symbols.folders, stringResource(R.string.no_folders_yet), text = stringResource(R.string.make_one_to_keep_things_together))
        else if (rows.isEmpty()) Nothing(Symbols.search, stringResource(R.string.no_matches))
        else Boxed { for ((folder, depth) in rows) key(folder.id) { FolderRowView(folder, dialogs, if (typed.isEmpty()) depth else 0, hasButton = true) } }
    }
}

@Composable fun TagsPage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    var renaming by remember { mutableStateOf<String?>(null) }
    FindPage(stringResource(R.string.tags), R.string.find_a_tag) { typed ->
        val tags = store.tags.filter { typed.isEmpty() || it.name.contains(typed, ignoreCase = true) }.sortedBy { it.name.lowercase() }
        if (store.tags.isEmpty()) Nothing(Symbols.tags, stringResource(R.string.no_tags_yet), text = stringResource(R.string.tags_you_or_ai_add_to_items_show_here))
        else if (tags.isEmpty()) Nothing(Symbols.search, stringResource(R.string.no_matches))
        else Boxed {
            for (tag in tags) key(tag.name) {
                Box {
                    var hasMenu by remember { mutableStateOf(false) }
                    BoxRow(tag.name, Symbols.tag, Modifier.testTag("tag-row"), count = tag.count, onLongClick = { hasMenu = true }, end = { MoreButton { hasMenu = true } }) { navigator.go(Place.Tagged(tag.name)) }
                    Box(Modifier.align(Alignment.BottomEnd)) {
                        AppMenu(hasMenu, { hasMenu = false }) {
                            MenuRow(R.string.rename, Symbols.pencil) { hasMenu = false; renaming = tag.name }
                            MenuRow(R.string.remove_from_every_item, Symbols.trash, tint = MaterialTheme.colorScheme.error) { hasMenu = false; store.make(Change.DeleteTag(tag.name), Words(R.string.removed_x, listOf(tag.name))) }
                        }
                    }
                }
            }
        }
    }
    renaming?.let { old ->
        AskName(R.string.rename_tag, R.string.new_name, old, stringResource(R.string.use_the_name_of_another_tag_to_merge_the), { renaming = null }) { store.make(Change.RenameTag(old, it), Words(R.string.renamed_to_x, listOf(it))) }
    }
}

// Highlights

/** What a page says while it asks the server, and when that didn't work. */
@Composable fun Asking(problem: ApiError?, retry: () -> Unit) =
    if (problem == null) Box(Modifier.fillMaxWidth().padding(top = 96.dp), Alignment.Center) { CircularProgressIndicator() }
    else Nothing(Symbols.offline, stringResource(if (problem == ApiError.Offline) R.string.youre_offline else R.string.something_went_wrong), text = problem.words.text()) { Button(retry) { Text(stringResource(R.string.try_again)) } }

/** Everything someone highlighted, newest first. */
@Composable fun HighlightsPage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val scope = rememberCoroutineScope()
    var all by remember { mutableStateOf<List<HighlightPage.Entry>?>(null) }
    var next by remember { mutableStateOf<Int?>(null) }
    var problem by remember { mutableStateOf<ApiError?>(null) }
    suspend fun load(offset: Int = 0) {
        problem = null
        store.ask { store.client.highlights(offset) }.onSuccess { page ->
            all = ((if (offset == 0) emptyList() else all.orEmpty()) + page.highlights).distinctBy { it.id }
            next = page.nextOffset
        }.onFailure { problem = it as ApiError }
    }
    LaunchedEffect(Unit) { load() }
    Column(Modifier.fillMaxSize()) {
        PageBar(stringResource(R.string.highlights), navigator::back)
        val shown = all
        if (shown == null) Asking(problem) { scope.launch { load() } }
        else if (shown.isEmpty()) Nothing(Symbols.highlighter, stringResource(R.string.no_highlights_yet), text = stringResource(R.string.select_text_while_you_read_to_highlight_it))
        else LazyColumn(Modifier.fillMaxSize().testTag("highlights"), contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            items(shown, { it.id }) { entry ->
                val quiet = MaterialTheme.colorScheme.onSurfaceVariant
                Column(Modifier.widthIn(max = 640.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(Shade.card).clickable { navigator.read(entry.itemId, fromList = true) }.padding(16.dp), Arrangement.spacedBy(8.dp)) {
                    Text(entry.quote, maxLines = 6, overflow = TextOverflow.Ellipsis)
                    if (entry.note.isNotEmpty()) Text(entry.note, color = quiet, style = MaterialTheme.typography.bodyMedium)
                    Text(entry.from, color = quiet, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            next?.let { offset -> item(offset) { LaunchedEffect(offset) { load(offset) }; CircularProgressIndicator() } }
        }
    }
}

// Shuffle

/** Brings up old saves one at a time, to keep, read or let go. */
@Composable fun ShufflePage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val scope = rememberCoroutineScope()
    var shown by remember { mutableStateOf<ShuffledItem?>(null) }
    var problem by remember { mutableStateOf<ApiError?>(null) }
    suspend fun another() { problem = null; store.ask { store.client.shuffle() }.onSuccess { store.know(it.items); shown = it }.onFailure { shown = null; problem = it as ApiError } }
    LaunchedEffect(Unit) { another() }
    BoxesPage(stringResource(R.string.shuffle), navigator::back, { if (!shown?.items.isNullOrEmpty()) IconAction(Symbols.shuffle, R.string.another) { scope.launch { another() } } }) {
        val now = shown
        val item = now?.items?.firstOrNull()
        when {
            now == null -> Asking(problem) { scope.launch { another() } }
            item == null -> Nothing(Symbols.shuffle, stringResource(R.string.all_caught_up), text = stringResource(R.string.saves_older_than_two_weeks_come_up_here_one))
            else -> {
                @Composable fun row(@StringRes name: Int, icon: androidx.compose.ui.graphics.vector.ImageVector, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, act: suspend () -> Unit) =
                    BoxRow(stringResource(name), icon, tint = tint) { scope.launch { act(); another() } }
                Column {
                    BoxTitle(pluralStringResource(R.plurals.x_old_saves_to_look_at, now.left, now.left))
                    ItemCard(store.items[item.id] ?: item, isOpen = false)
                }
                Boxed {
                    row(R.string.keep, Symbols.check, MaterialTheme.colorScheme.primary) { store.ask { store.client.keep(item.id) }.onFailure(store::say) }
                    row(R.string.read_later, Symbols.later) { if (item.readLaterAt == null) store.toggleLater(item) }
                    row(R.string.archive, Symbols.archive) { store.toggleArchive(item) }
                    row(R.string.move_to_trash, Symbols.trash, MaterialTheme.colorScheme.error) { store.trash(item) }
                }
                Text(stringResource(R.string.kept_items_rest_for_three_months_everything_else_can), Modifier.padding(horizontal = 16.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
