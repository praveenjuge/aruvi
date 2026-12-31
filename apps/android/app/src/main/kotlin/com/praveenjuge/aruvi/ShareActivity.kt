package com.praveenjuge.aruvi

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.*

/** What another app shares is saved by the time this is up. A folder, tags and a note can follow. */
open class ShareActivity : ComponentActivity() {
    private val ids = mutableStateListOf<String>()

    /** What to save, or why there's nothing. */
    protected open suspend fun saves(store: Store) = Incoming.shared(intent, this, store)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Turning the phone starts this again, and it mustn't save twice.
        savedInstanceState?.getStringArrayList("saved")?.let(ids::addAll)
        setContent {
            AruviTheme {
                val store = (application as AruviApp).session.store
                if (store == null) SignedOut(::finish) else CompositionLocalProvider(LocalStore provides store) { Saved({ saves(store) }, ids, ::finish) }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList("saved", ArrayList(ids))
    }
}

@Composable private fun SignedOut(close: () -> Unit) = PlainSheet(close) {
    Nothing(Symbols.user, stringResource(R.string.sign_in_first), text = stringResource(R.string.open_aruvi_and_sign_in_then_share_this_again))
}

@Composable private fun Saved(saves: suspend () -> Pair<List<Change.Save>, Words?>, ids: MutableList<String>, close: () -> Unit) {
    val store = LocalStore.current
    var isReady by remember { mutableStateOf(ids.isNotEmpty()) }
    var problem by remember { mutableStateOf<Words?>(null) }
    var undo by remember { mutableStateOf(emptyList<() -> Unit>()) }
    var folder by remember { mutableStateOf<String?>(null) }
    var tags by remember { mutableStateOf(emptyList<String>()) }
    var note by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        if (isReady) return@LaunchedEffect
        val (new, why) = saves()
        undo = new.map { store.make(it) }
        ids += new.map { it.id }
        problem = why
        isReady = true
    }
    // What was taken back stays on the sheet while that slides away.
    var undone by remember { mutableStateOf<List<Item>?>(null) }
    val items = undone ?: ids.mapNotNull { store.items[store.current(it)] }
    fun change(patch: Patch) { for (id in ids) store.make(Change.Update(listOf(store.current(id)), patch)) }
    // A note goes under the one that was there, when the link was in the library before.
    fun addNote() {
        if (note.isBlank()) return
        for (item in items) store.make(Change.Update(listOf(item.id), Patch(note = listOf(item.note, note.trim()).filter { it.isNotEmpty() }.joinToString("\n\n"))))
        note = ""
    }
    PlainSheet({ addNote(); close() }) { hide ->
        val first = items.firstOrNull()
        val failure = store.waiting.firstOrNull { it.failure != null && it.change.newId in ids }?.failure
        when {
            !isReady -> Box(Modifier.fillMaxWidth().padding(48.dp), Alignment.Center) { CircularProgressIndicator() }
            first == null -> Nothing(Symbols.info, stringResource(R.string.nothing_to_save), text = problem?.text() ?: stringResource(R.string.aruvi_keeps_links_notes_images_and_pdfs))
            failure != null -> Nothing(Symbols.problem, stringResource(R.string.couldnt_save), text = failure.ifEmpty { stringResource(R.string.something_went_wrong_please_try_again) })
            else -> {
                val isSent = store.waiting.none { it.change.newId in ids }
                Row(Modifier.padding(start = 24.dp, end = 24.dp, bottom = 16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                    Symbol(first.type.icon, tint = first.type.tone.color)
                    Column(Modifier.weight(1f)) {
                        Text(if (items.size == 1) first.shownTitle else pluralStringResource(R.plurals.x_files, items.size, items.size), style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(stringResource(if (isSent) R.string.just_saved else R.string.saved_on_this_device), Modifier.testTag("shared"), MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Boxes(Modifier.weight(1f, fill = false)) {
                    Boxed {
                        FilingRows(folder?.let(store::current), tags, { folder = store.makeFolder(it).also { made -> change(Patch(folder = made)) } }, { if (it != folder) { folder = it; change(Patch(folder = it.orEmpty())) } }) { new ->
                            change(Patch(addTags = (new - tags.toSet()).ifEmpty { null }, removeTags = (tags - new.toSet()).ifEmpty { null }))
                            tags = new
                        }
                    }
                    if (first.type != ItemType.Note) OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth().testTag("share-note"), label = { Text(stringResource(R.string.note)) }, minLines = 2, maxLines = 5, shape = RoundedCornerShape(16.dp))
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End)) {
                        if (undo.isNotEmpty()) TextButton({ undone = items; undo.forEach { it() }; note = ""; hide() }, Modifier.testTag("undo")) { Text(stringResource(R.string.undo)) }
                        Button({ addNote(); hide() }, Modifier.testTag("done")) { Text(stringResource(R.string.done)) }
                    }
                }
            }
        }
    }
}
