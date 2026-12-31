package com.praveenjuge.aruvi

import android.text.format.Formatter
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.Place
import com.praveenjuge.aruvi.kit.StorageUsage

/** Bytes, the way Android writes them. */
@Composable fun Long.asSize(): String = Formatter.formatShortFileSize(LocalContext.current, this)

/** How much room the library takes on the server, and what this device keeps of it. */
@Composable fun StoragePage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    var here by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(Unit) { here = store.roomHere(); store.loadStorage() }
    BoxesPage(stringResource(R.string.storage), navigator::back) {
        val storage = store.storage
        if (storage != null) {
            val trash = storage.usage.trash
            Column { Boxed { Total(storage.usage) }; Room(storage.usage.room) }
            Boxed { BoxRow(stringResource(R.string.trash), Symbols.trash, value = pluralStringResource(R.plurals.x_items_x, trash.count, trash.count, trash.bytes.asSize())) { navigator.go(Place.Fixed.Trash) } }
            Column {
                Boxed {
                    BoxRow(stringResource(R.string.keep_page_snapshots), Symbols.snapshot, Modifier.toggleable(storage.keepsSnapshots, role = Role.Switch, onValueChange = store::keepSnapshots).testTag("snapshots"),
                        end = { Switch(storage.keepsSnapshots, null) })
                }
                BoxNote(stringResource(R.string.a_copy_of_each_link_you_save_so_it))
            }
        } else if (store.isOffline) Boxed { BoxRow(stringResource(R.string.sizes_show_here_once_youre_online), Symbols.offline) }
        Column {
            Boxed { BoxRow(stringResource(R.string.on_this_device), Symbols.device, value = here?.asSize()) }
            BoxNote(stringResource(R.string.read_later_and_items_youve_opened_are_here_when))
        }
    }
}

@Composable private fun Room(room: StorageUsage.Room) {
    val limit = room.limit ?: return
    if (room.used >= limit) BoxNote(stringResource(R.string.your_room_for_files_is_full_links_and_notes), color = MaterialTheme.colorScheme.error)
    else BoxNote(stringResource(R.string.files_use_x_of_your_x, room.used.asSize(), limit.asSize()))
}

private val StorageUsage.Kind.label get() = when (this) {
    StorageUsage.Kind.Files -> R.string.images_and_pdfs
    StorageUsage.Kind.Snapshots -> R.string.page_snapshots
    StorageUsage.Kind.Text -> R.string.page_text
    StorageUsage.Kind.Items -> R.string.items_and_search_index
}
private val StorageUsage.Kind.color: Color @Composable get() = MaterialTheme.colorScheme.primary.let {
    when (this) {
        StorageUsage.Kind.Files -> it
        StorageUsage.Kind.Snapshots -> it.copy(alpha = 0.62f)
        StorageUsage.Kind.Text -> it.copy(alpha = 0.34f)
        StorageUsage.Kind.Items -> MaterialTheme.colorScheme.outline
    }
}

@Composable private fun Total(usage: StorageUsage) = Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
    Text(stringResource(R.string.x_used, usage.total.asSize()), style = MaterialTheme.typography.titleMedium)
    Shares(usage.parts.filter { it.second > 0 })
    for ((kind, bytes) in usage.parts) Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).background(kind.color, CircleShape))
        val quiet = MaterialTheme.colorScheme.onSurfaceVariant
        // Side by side, the largest text breaks a size in two.
        if (isLargeText) Column { Text(stringResource(kind.label)); Text(bytes.asSize(), color = quiet) }
        else { Text(stringResource(kind.label), Modifier.weight(1f)); Text(bytes.asSize(), color = quiet) }
    }
}

/** A bar cut up by how big each part is. One with anything in it stays wide enough to see. */
@Composable private fun Shares(parts: List<Pair<StorageUsage.Kind, Long>>) = BoxWithConstraints(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant)) {
    val gap = 2.dp
    val least = 3.dp
    val room = maxWidth - gap * (parts.size - 1).coerceAtLeast(0) - least * parts.size
    val total = parts.sumOf { it.second }.coerceAtLeast(1)
    Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
        for ((kind, bytes) in parts) Box(Modifier.width(least + room * (bytes.toFloat() / total)).fillMaxHeight().background(kind.color))
    }
}
