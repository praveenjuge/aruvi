package com.praveenjuge.aruvi

import android.text.format.DateUtils
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.praveenjuge.aruvi.kit.*
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset

/** A day, and the time too when it matters, the way this device writes them. */
@Composable fun Long.day(withTime: Boolean = false): String =
    DateUtils.formatDateTime(LocalContext.current, this, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH or if (withTime) DateUtils.FORMAT_SHOW_TIME else DateUtils.FORMAT_SHOW_YEAR)

/** What's known about an item, and what can be changed: its note, folder, tags and reminder. */
@Composable fun DetailsSheet(opened: String, close: () -> Unit) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val id = store.current(opened)
    val item = store.items[id] ?: return
    var related by remember { mutableStateOf(emptyList<Item>()) }
    var isWriting by remember { mutableStateOf(false) }
    LaunchedEffect(id) {
        store.open(id)
        store.ask { store.client.related(id) }.onSuccess { store.know(it); related = it }
    }
    Sheet(stringResource(R.string.details), close) { hide ->
        Boxes(Modifier.weight(1f, fill = false).testTag("details")) {
            item.summary?.ifEmpty { null }?.let { Boxed(stringResource(R.string.summary)) { SelectionContainer { Text(it, Modifier.padding(16.dp)) } } }
            Boxed {
                FilingRows(item.folderId, item.tags.map { it.name }, { store.move(id, store.makeFolder(it)) }, { store.move(id, it) }) { store.setTags(id, it) }
                ReminderRow(item)
            }
            if (item.type != ItemType.Note) Boxed(stringResource(R.string.note)) {
                Text(item.note.ifEmpty { stringResource(R.string.add_a_note) }, Modifier.fillMaxWidth().clickable { isWriting = true }.testTag("note").heightIn(min = 56.dp).padding(16.dp),
                    if (item.note.isEmpty()) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
            }
            val highlights = store.details[id]?.highlights.orEmpty()
            if (highlights.isNotEmpty()) Boxed(stringResource(R.string.highlights)) {
                for (highlight in highlights) key(highlight.id) {
                    Row(Modifier.padding(start = 16.dp, top = 8.dp, end = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                            Text(highlight.quote, maxLines = 5, overflow = TextOverflow.Ellipsis)
                            if (highlight.note.isNotEmpty()) Text(highlight.note, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                        }
                        IconAction(Symbols.trash, R.string.remove_highlight, tint = MaterialTheme.colorScheme.error) { store.make(Change.RemoveHighlight(highlight.id, id), Words(R.string.highlight_removed)) }
                    }
                }
            }
            if (related.isNotEmpty()) Boxed(stringResource(R.string.related)) {
                for (other in related) BoxRow(other.shownTitle, other.type.icon, tint = other.type.tone.color) { hide(); navigator.read(other.id) }
            }
            Boxed {
                Fact(stringResource(R.string.saved), item.savedAt.day())
                item.url?.let { Fact(stringResource(R.string.address), it) }
                if (item.type == ItemType.Link) BoxRow(stringResource(R.string.fetch_again), Symbols.refresh) { store.make(Change.Refetch(listOf(id))) }
            }
        }
    }
    if (isWriting) NoteEditor(item) { isWriting = false }
}

@Composable private fun Fact(name: String, value: String) = Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
    Text(name, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
    SelectionContainer { Text(value, maxLines = 3, overflow = TextOverflow.Ellipsis) }
}

private fun morning(days: Long) = LocalDate.now().plusDays(days).atTime(9, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

@Composable private fun ReminderRow(item: Item) = Box {
    val store = LocalStore.current
    var hasMenu by remember { mutableStateOf(false) }
    var isPicking by remember { mutableStateOf(false) }
    BoxRow(stringResource(R.string.remind_me), Symbols.clock, Modifier.testTag("remind"), value = item.remindAt?.day(withTime = true) ?: stringResource(R.string.never)) { hasMenu = true }
    Box(Modifier.align(Alignment.BottomEnd)) {
        AppMenu(hasMenu, { hasMenu = false }) {
            for ((name, days) in listOf(R.string.tomorrow_morning to 1L, R.string.next_week to 7L, R.string.in_a_month to 30L)) MenuRow(name, Symbols.clock) { hasMenu = false; store.remind(item.id, morning(days)) }
            MenuRow(R.string.pick_a_time, Symbols.newest) { hasMenu = false; isPicking = true }
            if (item.remindAt != null) MenuRow(R.string.clear_reminder, Symbols.close, tint = MaterialTheme.colorScheme.error) { hasMenu = false; store.remind(item.id, null) }
        }
    }
    if (isPicking) TimeChooser(item.remindAt ?: morning(1), { isPicking = false }) { store.remind(item.id, it) }
}

/** Asks for a day, then for a time on it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun TimeChooser(from: Long, close: () -> Unit, pick: (Long) -> Unit) {
    val start = remember { Instant.ofEpochMilli(maxOf(from, System.currentTimeMillis())).atZone(ZoneId.systemDefault()) }
    // The calendar counts days in UTC.
    fun LocalDate.utc() = atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val today = remember { LocalDate.now().utc() }
    val day = rememberDatePickerState(start.toLocalDate().utc(), selectableDates = object : SelectableDates { override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis >= today })
    val time = rememberTimePickerState(start.hour, start.minute)
    var hasDay by remember { mutableStateOf(false) }
    val picked = day.selectedDateMillis?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().atTime(LocalTime.of(time.hour, time.minute)).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() }
    val cancel: @Composable () -> Unit = { TextButton(close) { Text(stringResource(R.string.cancel)) } }
    if (!hasDay) DatePickerDialog(close, { TextButton({ hasDay = true }, enabled = picked != null) { Text(stringResource(R.string.go_on)) } }, dismissButton = cancel) { DatePicker(day) }
    else AlertDialog(close, { TextButton({ picked?.let(pick); close() }, enabled = picked != null && picked > System.currentTimeMillis()) { Text(stringResource(R.string.set_reminder)) } }, dismissButton = cancel,
        text = { TimePicker(time) })
}

/** A note's words, or the note on something else, with the whole screen to write in. */
@Composable fun NoteEditor(item: Item, close: () -> Unit) = Dialog(close, DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    ClearBars()
    val store = LocalStore.current
    var title by remember { mutableStateOf(item.title) }
    var note by remember { mutableStateOf(item.note) }
    val focus = remember { FocusRequester() }
    val save = {
        val patch = Patch(title = title.takeIf { it != item.title }, note = note.takeIf { it != item.note })
        if (patch != Patch()) store.make(Change.Update(listOf(item.id), patch), Words(R.string.just_saved))
        close()
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Surface(Modifier.fillMaxSize(), color = Shade.paper) {
        Column(Modifier.imePadding()) {
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(4.dp), Arrangement.SpaceBetween) {
                IconAction(Symbols.close, R.string.cancel, onClick = close)
                IconAction(Symbols.check, R.string.save, Modifier.testTag("save-note"), MaterialTheme.colorScheme.primary, onClick = save)
            }
            val side = Modifier.widthIn(max = 720.dp).fillMaxWidth().align(Alignment.CenterHorizontally).padding(horizontal = 20.dp, vertical = 8.dp)
            val cursor = SolidColor(MaterialTheme.colorScheme.primary)
            val color = MaterialTheme.colorScheme.onSurface
            val titleName = stringResource(R.string.title)
            val noteName = stringResource(R.string.note)
            BasicTextField(title, { title = it }, side.semantics { contentDescription = titleName }, textStyle = MaterialTheme.typography.headlineSmall.copy(color), cursorBrush = cursor) { field ->
                Box { if (title.isEmpty()) Text(titleName, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.headlineSmall); field() }
            }
            BasicTextField(note, { note = it }, side.weight(1f).focusRequester(focus).testTag("note-text").semantics { contentDescription = noteName }, textStyle = MaterialTheme.typography.bodyLarge.copy(color), cursorBrush = cursor) { field ->
                Box { if (note.isEmpty()) Text(noteName, color = MaterialTheme.colorScheme.onSurfaceVariant); field() }
            }
        }
    }
}
