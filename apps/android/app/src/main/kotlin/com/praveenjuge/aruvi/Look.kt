package com.praveenjuge.aruvi

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.*

@Composable fun Symbol(icon: ImageVector, modifier: Modifier = Modifier, says: String? = null, tint: Color = LocalContentColor.current, size: Dp = 24.dp) =
    Icon(icon, says, modifier.size(size), tint)

/** A button that's only an icon, with its name for TalkBack. */
@Composable fun IconAction(icon: ImageVector, @StringRes name: Int, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current, enabled: Boolean = true, onClick: () -> Unit) =
    IconButton(onClick, modifier, enabled) { Symbol(icon, says = stringResource(name), tint = if (enabled) tint else LocalContentColor.current) }

@Composable fun AppMenu(isOpen: Boolean, close: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    DropdownMenu(isOpen, close, shape = RoundedCornerShape(16.dp), containerColor = MaterialTheme.colorScheme.surfaceContainerHigh, content = content)

@Composable fun MenuRow(@StringRes name: Int, icon: ImageVector, isPicked: Boolean = false, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, onClick: () -> Unit) =
    MenuRow(stringResource(name), icon, isPicked, tint, onClick)
@Composable fun MenuRow(name: String, icon: ImageVector, isPicked: Boolean = false, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, onClick: () -> Unit) =
    DropdownMenuItem(
        text = { Text(name) }, onClick = onClick,
        leadingIcon = { Symbol(icon, tint = tint, size = 20.dp) },
        trailingIcon = if (isPicked) ({ Symbol(Symbols.check, tint = MaterialTheme.colorScheme.primary, size = 20.dp) }) else null
    )

/** The largest text needs a whole line for what otherwise sits side by side. */
val isLargeText: Boolean @Composable get() = LocalDensity.current.fontScale >= 1.5f

@Composable fun Words.text() = text(LocalContext.current)

/** What a page says when there's nothing on it. */
@Composable fun Nothing(icon: ImageVector, title: String, modifier: Modifier = Modifier, text: String? = null, action: @Composable (() -> Unit)? = null) =
    Column(modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Symbol(icon, tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 40.dp)
        Spacer(Modifier.height(16.dp))
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        if (text != null) Text(text, Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        if (action != null) Box(Modifier.padding(top = 20.dp)) { action() }
    }

val ItemType.icon get() = when (this) {
    ItemType.Link -> Symbols.link
    ItemType.Note, ItemType.Other -> Symbols.note
    ItemType.Image -> Symbols.image
    ItemType.Pdf -> Symbols.pdf
}
val ItemType.tone get() = when (this) {
    ItemType.Link -> Tone.Blue
    ItemType.Note, ItemType.Other -> Tone.Amber
    ItemType.Image -> Tone.Violet
    ItemType.Pdf -> Tone.Rose
}
val ItemType.label get() = when (this) {
    ItemType.Link -> R.string.link
    ItemType.Note, ItemType.Other -> R.string.note
    ItemType.Image -> R.string.image
    ItemType.Pdf -> R.string.pdf
}
val ItemType.plural get() = when (this) {
    ItemType.Link -> R.string.links
    ItemType.Note, ItemType.Other -> R.string.notes
    ItemType.Image -> R.string.images
    ItemType.Pdf -> R.string.pdfs
}

val Place.icon get() = when (this) {
    Place.Fixed.Everything -> Symbols.everything
    Place.Fixed.Later -> Symbols.later
    Place.Fixed.Pinned -> Symbols.pin
    Place.Fixed.Reminders -> Symbols.clock
    Place.Fixed.Untagged -> Symbols.untagged
    Place.Fixed.Unfiled -> Symbols.unfiled
    Place.Fixed.Broken -> Symbols.broken
    Place.Fixed.Archive -> Symbols.archive
    Place.Fixed.Trash -> Symbols.trash
    is Place.InFolder -> Symbols.folder
    is Place.Tagged -> Symbols.tag
}
val Place.Fixed.label get() = when (this) {
    Place.Fixed.Everything -> R.string.everything
    Place.Fixed.Later -> R.string.read_later
    Place.Fixed.Pinned -> R.string.pinned
    Place.Fixed.Reminders -> R.string.reminders
    Place.Fixed.Untagged -> R.string.untagged
    Place.Fixed.Unfiled -> R.string.not_in_a_folder
    Place.Fixed.Broken -> R.string.broken_links
    Place.Fixed.Archive -> R.string.place_archive
    Place.Fixed.Trash -> R.string.trash
}
@Composable fun Place.title(folders: List<Folder>): String = when (this) {
    is Place.Fixed -> stringResource(label)
    is Place.InFolder -> folders.firstOrNull { it.id == id }?.name ?: stringResource(R.string.folder)
    is Place.Tagged -> name
}

val Item.shownTitle: String @Composable get() = displayTitle ?: stringResource(R.string.untitled)
