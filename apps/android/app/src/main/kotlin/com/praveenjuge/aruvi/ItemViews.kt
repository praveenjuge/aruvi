package com.praveenjuge.aruvi

import android.content.ClipData
import android.content.Intent
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.*
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.Item
import com.praveenjuge.aruvi.kit.ItemState
import com.praveenjuge.aruvi.kit.ItemType
import com.praveenjuge.aruvi.kit.Tone
import com.praveenjuge.aruvi.kit.placeholder
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A saved picture, fetched with the sign-in when it's the Aruvi's own. `otherwise` shows when there's none, or it takes a while. */
@Composable fun Picture(address: String, modifier: Modifier = Modifier, size: Int = Pictures.SMALL, fits: Boolean = false, otherwise: @Composable () -> Unit = {}) {
    val store = LocalStore.current
    var image by remember(address, size) { mutableStateOf(store.readyPicture(address, size)) }
    var isMissing by remember(address, size) { mutableStateOf(false) }
    LaunchedEffect(address, size) {
        val slow = launch { delay(600); isMissing = image == null }
        if (image == null) image = store.picture(address, size)
        slow.cancel()
        isMissing = image == null
    }
    Crossfade(image, modifier, tween(150)) { shown ->
        if (shown != null) Image(shown.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = if (fits) ContentScale.Fit else ContentScale.Crop)
        else Box(Modifier.fillMaxSize(), Alignment.Center) { if (isMissing) otherwise() }
    }
}

@Composable private fun TypeIcon(item: Item, size: Dp) = Symbol(item.type.icon, tint = item.type.tone.color, size = size)

/** An item's picture, or a note's words, or the icon of where it's from. */
@Composable private fun ItemMedia(item: Item, isSmall: Boolean, modifier: Modifier) = Box(modifier.clearAndSetSemantics {}, Alignment.Center) {
    val icon = if (isSmall) 22.dp else 40.dp
    val picture = item.picture
    val favicon = item.faviconUrl
    if (picture != null) Picture(picture, Modifier.fillMaxSize(), if (isSmall) 160 else 600) { TypeIcon(item, icon) }
    else if (!isSmall && item.type == ItemType.Note && item.blurb.isNotEmpty())
        Text(item.blurb, Modifier.fillMaxSize().padding(12.dp), style = MaterialTheme.typography.bodySmall, overflow = TextOverflow.Ellipsis)
    else if (favicon != null) Picture(favicon, Modifier.size(icon).clip(RoundedCornerShape(if (isSmall) 4.dp else 8.dp)), 128) { TypeIcon(item, icon) }
    else TypeIcon(item, icon)
}

private class Mark(val icon: ImageVector, val color: Color, val words: Int)

@Composable private fun marks(item: Item): List<Mark> {
    val store = LocalStore.current
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val red = MaterialTheme.colorScheme.error
    val entry = store.waiting.firstOrNull { it.change.placeholder?.id == item.id }
    return listOfNotNull(
        when {
            entry != null -> if (entry.failure == null) Mark(Symbols.unsent, quiet, R.string.not_sent_yet) else Mark(Symbols.problem, red, R.string.couldnt_save)
            item.fetchStatus == "pending" -> Mark(Symbols.fetching, quiet, R.string.fetching)
            item.fetchStatus == "failed" -> Mark(Symbols.problem, red, R.string.couldnt_fetch)
            item.brokenAt != null -> Mark(Symbols.broken, red, R.string.broken)
            else -> null
        },
        if (item.pinnedAt != null) Mark(Symbols.pin, Tone.Amber.color, R.string.pinned) else null
    )
}

/** An item's name on one line, with a small mark for what's unfinished or wrong. Every list and grid shows it like this. */
@Composable private fun ItemName(item: Item, modifier: Modifier = Modifier) {
    val marks = marks(item)
    // What it is and where it's from aren't drawn, but TalkBack still says them.
    val spoken = (listOfNotNull(item.shownTitle, stringResource(item.type.label), item.site) + marks.map { stringResource(it.words) }).joinToString(", ")
    Row(modifier.clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        Text(item.shownTitle, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = if (isLargeText) 2 else 1, overflow = TextOverflow.Ellipsis)
        for (mark in marks) Symbol(mark.icon, tint = mark.color, size = 16.dp)
    }
}

/** Opens on a tap, and shows what else can be done on a long press. */
@Composable private fun Pressable(item: Item, isOpen: Boolean, modifier: Modifier, content: @Composable () -> Unit) {
    val navigator = LocalNavigator.current
    val context = LocalContext.current
    val feedback = LocalHapticFeedback.current
    var hasMenu by remember { mutableStateOf(false) }
    val actions = stringResource(R.string.item_actions)
    Box {
        Box(modifier.testTag("item").semantics { selected = isOpen }.combinedClickable(
            onLongClickLabel = actions, onLongClick = { feedback.performHapticFeedback(HapticFeedbackType.LongPress); hasMenu = true }
        ) { navigator.open(item, context) }) { content() }
        ItemMenu(item, hasMenu) { hasMenu = false }
    }
}

@Composable fun ItemCard(item: Item, isOpen: Boolean, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(16.dp)
    Pressable(item, isOpen, modifier.clip(shape).background(Shade.card).then(if (isOpen) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, shape) else Modifier)) {
        Column {
            ItemMedia(item, isSmall = false, Modifier.fillMaxWidth().aspectRatio(4f / 3))
            ItemName(item, Modifier.padding(12.dp))
        }
    }
}

@Composable fun ItemRow(item: Item, isOpen: Boolean, modifier: Modifier = Modifier) =
    Pressable(item, isOpen, modifier.background(if (isOpen) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            ItemMedia(item, isSmall = true, Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).background(Shade.card))
            ItemName(item)
        }
    }

/** Everything that can be done to an item from a menu. */
@Composable fun ItemMenu(item: Item, isOpen: Boolean, inReader: Boolean = false, close: () -> Unit) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val red = MaterialTheme.colorScheme.error
    val web = item.webUrl
    @Composable fun row(name: Int, icon: ImageVector, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, act: () -> Unit) = MenuRow(name, icon, tint = tint) { close(); act() }
    var asking by remember { mutableStateOf<ItemQuestion?>(null) }
    AppMenu(isOpen, close) {
        if (item.state == ItemState.Trashed) {
            row(R.string.restore, Symbols.restore) { store.restore(item) }
            row(R.string.delete_forever, Symbols.trash, red) { asking = ItemQuestion.Forever }
        } else {
            row(R.string.details, Symbols.info) { asking = ItemQuestion.Details }
            if (web != null && !inReader) row(R.string.open_original, Symbols.external) { navigator.visit(web, context) }
            if (item.readLaterAt == null) row(R.string.read_later, Symbols.later) { store.toggleLater(item) } else row(R.string.mark_read, Symbols.read) { store.toggleLater(item) }
            if (item.pinnedAt == null) row(R.string.pin, Symbols.pin) { store.togglePin(item) } else row(R.string.unpin, Symbols.unpin) { store.togglePin(item) }
            row(R.string.move_to_folder, Symbols.folder) { asking = ItemQuestion.Folder }
            row(R.string.add_tags_more, Symbols.tag) { asking = ItemQuestion.Tags }
            if (web != null) {
                row(R.string.copy_link, Symbols.copy) { scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(web, web))) } }
                row(R.string.share, Symbols.share) { share(web, context) }
            }
            if (item.state == ItemState.Archived) row(R.string.unarchive, Symbols.unarchive) { store.toggleArchive(item) } else row(R.string.archive, Symbols.archive) { store.toggleArchive(item) }
            row(R.string.move_to_trash, Symbols.trash, red) { store.trash(item); if (inReader) navigator.back() }
        }
    }
    val done = { asking = null }
    when (asking) {
        ItemQuestion.Details -> DetailsSheet(item.id, done)
        ItemQuestion.Folder -> FolderChooser(store.folders, item.folderId, make = { store.move(item.id, store.makeFolder(it)) }, close = done) { store.move(item.id, it) }
        ItemQuestion.Tags -> TagChooser(store.tags.map { it.name }, item.tags.map { it.name }, done) { store.setTags(item.id, it) }
        ItemQuestion.Forever -> Ask(R.string.delete_forever_question, stringResource(R.string.this_cant_be_undone), R.string.delete_forever, done) { store.deleteForever(item); if (inReader) navigator.back() }
        null -> Unit
    }
}

private enum class ItemQuestion { Details, Folder, Tags, Forever }

fun share(url: String, context: android.content.Context) {
    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url), null))
}

/** Where it's from, how long it takes, and whether something is off. */
@Composable fun ItemMeta(item: Item) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val favicon = item.faviconUrl
    CompositionLocalProvider(LocalContentColor provides quiet, LocalTextStyle provides MaterialTheme.typography.bodyMedium) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            if (favicon != null) Picture(favicon, Modifier.size(18.dp).clip(RoundedCornerShape(4.dp)), 64) { TypeIcon(item, 18.dp) } else TypeIcon(item, 18.dp)
            Text(item.site ?: stringResource(item.type.label), maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium)
            item.minutes?.let { Text(pluralStringResource(R.plurals.x_min, it, it)) }
            when {
                item.fetchStatus == "pending" -> Text(stringResource(R.string.fetching))
                item.fetchStatus == "failed" -> Text(stringResource(R.string.couldnt_fetch), color = MaterialTheme.colorScheme.error)
                item.brokenAt != null -> Text(stringResource(R.string.broken), color = MaterialTheme.colorScheme.error)
            }
            if (item.remindAt != null) Symbol(Symbols.clock, says = stringResource(R.string.reminder), size = 18.dp)
            if (item.pinnedAt != null) Symbol(Symbols.pin, says = stringResource(R.string.pinned), tint = Tone.Amber.color, size = 18.dp)
            if (item.readLaterAt != null) Symbol(Symbols.later, says = stringResource(R.string.read_later), tint = MaterialTheme.colorScheme.primary, size = 18.dp)
        }
    }
}
