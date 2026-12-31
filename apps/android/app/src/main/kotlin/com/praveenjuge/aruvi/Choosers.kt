package com.praveenjuge.aruvi

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogWindowProvider
import com.praveenjuge.aruvi.kit.*
import kotlinx.coroutines.launch

/** What's in a sheet or a dialog reaches behind Android's buttons, as the pages do. */
@Composable fun ClearBars() {
    val window = (LocalView.current.parent as? DialogWindowProvider)?.window
    SideEffect { window?.isNavigationBarContrastEnforced = false }
}

/** A sheet from the bottom. `hide` closes it the way it came. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun PlainSheet(close: () -> Unit, content: @Composable ColumnScope.(hide: () -> Unit) -> Unit) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    ModalBottomSheet(close, sheetState = state, containerColor = MaterialTheme.colorScheme.background) {
        ClearBars()
        content { scope.launch { state.hide() }.invokeOnCompletion { close() } }
    }
}

/** A sheet that starts with a title. */
@Composable fun Sheet(title: String, close: () -> Unit, content: @Composable ColumnScope.(hide: () -> Unit) -> Unit) =
    PlainSheet(close) { hide ->
        Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            IconAction(Symbols.check, R.string.done, Modifier.testTag("done"), MaterialTheme.colorScheme.primary, onClick = hide)
        }
        content(hide)
    }

@Composable private fun Picked() = Symbol(Symbols.check, tint = MaterialTheme.colorScheme.primary, size = 20.dp)

/** Picks a folder to file something in, or makes one. */
@Composable fun FolderChooser(
    folders: List<Folder>, picked: String?, disabled: Set<String> = emptySet(), none: Int = R.string.no_folder, make: ((String) -> Unit)? = null, close: () -> Unit, pick: (String?) -> Unit
) = Sheet(stringResource(R.string.folder), close) { hide ->
    var text by remember { mutableStateOf("") }
    val typed = text.trim()
    val rows = folders.tree(filing = true).filter { typed.isEmpty() || it.folder.name.contains(typed, ignoreCase = true) }
    SearchField(text, { text = it }, stringResource(if (make == null) R.string.find_a_folder else R.string.find_or_make_a_folder), Modifier.padding(horizontal = 16.dp), "find")
    LazyColumn(Modifier.fillMaxWidth().heightIn(min = 320.dp), contentPadding = PaddingValues(vertical = 8.dp)) {
        if (typed.isEmpty()) item { BoxRow(stringResource(none), Symbols.close, Modifier.semantics { selected = picked == null }, end = { if (picked == null) Picked() }) { pick(null); hide() } }
        items(rows, { it.folder.id }) { (folder, depth) ->
            BoxRow(folder.name, Symbols.folder, Modifier.semantics { selected = folder.id == picked }, Tone.ofFolder(folder.id).color, depth = if (typed.isEmpty()) depth else 0,
                enabled = folder.id !in disabled, end = { if (folder.id == picked) Picked() }) { pick(folder.id); hide() }
        }
        if (make != null && typed.isNotEmpty() && folders.none { it.name.equals(typed, ignoreCase = true) })
            item { BoxRow(stringResource(R.string.make_x, typed), Symbols.folderPlus, tint = MaterialTheme.colorScheme.primary) { make(typed); hide() } }
    }
}

/** Picks tags, from those there are or new ones. */
@Composable fun TagChooser(known: List<String>, tags: List<String>, close: () -> Unit, change: (List<String>) -> Unit) = Sheet(stringResource(R.string.tags), close) {
    var text by remember { mutableStateOf("") }
    // Those picked when it opened stay on top, so nothing moves under a finger.
    val first = remember { tags }
    val typed = text.trim().removePrefix("#").lowercase().take(50)
    val all = (first + tags + known).distinct().filter { typed.isEmpty() || it.contains(typed, ignoreCase = true) }
    fun add(tag: String) {
        // A comma would make two of it on the way to the server.
        val clean = tag.replace(",", " ")
        if (clean !in tags) change(tags + clean)
        text = ""
    }
    SearchField(text, { text = it }, stringResource(R.string.add_tags), Modifier.padding(horizontal = 16.dp), "find") { if (typed.isNotEmpty()) add(typed) }
    LazyColumn(Modifier.fillMaxWidth().heightIn(min = 320.dp), contentPadding = PaddingValues(vertical = 8.dp)) {
        if (typed.isNotEmpty() && typed !in known && typed !in tags) item { BoxRow(stringResource(R.string.add_the_tag_x, typed), Symbols.add, tint = MaterialTheme.colorScheme.primary) { add(typed) } }
        items(all, { it }) { tag ->
            val isOn = tag in tags
            BoxRow(tag, Symbols.tag, Modifier.semantics { selected = isOn }, end = { if (isOn) Picked() }) { if (isOn) change(tags - tag) else add(tag) }
        }
    }
}

/** The two rows that file something, wherever it's shown. */
@Composable fun FilingRows(folder: String?, tags: List<String>, make: (String) -> Unit, file: (String?) -> Unit, tag: (List<String>) -> Unit) {
    val store = LocalStore.current
    var isFiling by remember { mutableStateOf(false) }
    var isTagging by remember { mutableStateOf(false) }
    val none = stringResource(R.string.none)
    BoxRow(stringResource(R.string.folder), Symbols.folder, Modifier.testTag("folder"), value = folder?.let(store.folders::path) ?: none) { isFiling = true }
    BoxRow(stringResource(R.string.tags), Symbols.tag, Modifier.testTag("tags"), value = tags.joinToString(", ").ifEmpty { none }) { isTagging = true }
    if (isFiling) FolderChooser(store.folders, folder, make = make, close = { isFiling = false }, pick = file)
    if (isTagging) TagChooser(store.tags.map { it.name }, tags, { isTagging = false }, tag)
}
