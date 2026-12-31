package com.praveenjuge.aruvi

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.text.Spanned
import android.text.method.LinkMovementMethod
import android.util.TypedValue
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.widget.TextView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.graphics.createBitmap
import com.praveenjuge.aruvi.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext

/** A highlight whose note is being written, new or not. */
private data class Noting(val id: String?, val quote: String, val prefix: String = "", val note: String = "")

/** One item: its text to read, or its image or PDF. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun ReadPage(opened: String) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val context = LocalContext.current
    val id = store.current(opened)
    val detail = store.details[id]
    val item = detail?.item ?: store.items[id]
    var problem by remember(id) { mutableStateOf<ApiError?>(null) }
    var noting by remember { mutableStateOf<Noting?>(null) }
    var isEditing by remember { mutableStateOf(false) }
    LaunchedEffect(id) { problem = store.open(id) }

    Scaffold(containerColor = Shade.paper, topBar = {
        TopAppBar({}, colors = TopAppBarDefaults.topAppBarColors(containerColor = Shade.paper, scrolledContainerColor = Shade.paper), navigationIcon = {
            if (navigator.isWide) IconAction(Symbols.close, R.string.close, Modifier.testTag("close-item")) { navigator.close() } else IconAction(Symbols.back, R.string.back) { navigator.back() }
        }, actions = {
            if (item != null) {
                item.webUrl?.let { url -> IconAction(Symbols.external, R.string.open_original, Modifier.testTag("original")) { navigator.visit(url, context) } }
                if (item.state != ItemState.Trashed) {
                    if (item.type == ItemType.Note) IconAction(Symbols.pencil, R.string.edit, Modifier.testTag("edit")) { isEditing = true }
                    val isLater = item.readLaterAt != null
                    IconAction(if (isLater) Symbols.read else Symbols.later, if (isLater) R.string.mark_read else R.string.read_later, Modifier.testTag("later"), if (isLater) MaterialTheme.colorScheme.primary else LocalContentColor.current) { store.toggleLater(item) }
                }
                Box {
                    var hasMenu by remember { mutableStateOf(false) }
                    IconAction(Symbols.more, R.string.item_actions, Modifier.testTag("actions")) { hasMenu = true }
                    ItemMenu(item, hasMenu, inReader = true) { hasMenu = false }
                }
            }
        })
    }) { room ->
        Box(Modifier.fillMaxSize().padding(top = room.calculateTopPadding())) {
            val file = item?.file
            when {
                item == null && problem == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                item == null -> if (problem == ApiError.Offline) Nothing(Symbols.offline, stringResource(R.string.youre_offline), text = stringResource(R.string.read_later_and_items_youve_opened_are_here_when))
                    else Nothing(Symbols.info, stringResource(R.string.this_item_isnt_in_your_library))
                item.type == ItemType.Pdf && file != null -> Pdf("/api/v1/files/${file.id}")
                else -> Column(Modifier.fillMaxSize().testTag("reader").verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
                    Column(Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(start = 20.dp, top = 4.dp, end = 20.dp, bottom = 32.dp).navigationBarsPadding(), Arrangement.spacedBy(16.dp)) {
                        SelectionContainer { Text(item.shownTitle, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold) }
                        ItemMeta(item)
                        val picture = item.picture
                        if (picture != null && item.type == ItemType.Image) ZoomablePicture(picture, item.shownTitle)
                        else if (picture != null && item.type == ItemType.Link) Picture(picture, Modifier.fillMaxWidth().aspectRatio(16f / 9).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest))
                        val markdown = if (item.type == ItemType.Note) item.note else detail?.content
                        when {
                            !markdown.isNullOrEmpty() -> Prose(item, markdown, detail, noteThis = { noting = it }) { highlight -> noting = Noting(highlight.id, highlight.quote, note = highlight.note) }
                            detail == null && problem == null -> CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally).padding(top = 32.dp))
                            item.type == ItemType.Link -> Nothing(if (item.fetchStatus == "pending") Symbols.clock else Symbols.link,
                                stringResource(if (item.fetchStatus == "pending") R.string.fetching_the_page else R.string.no_text_to_read_here), text = if (store.isOffline) stringResource(R.string.youre_offline) else null) {
                                item.webUrl?.let { url -> Button({ navigator.visit(url, context) }) { Text(stringResource(R.string.open_original)) } }
                            }
                        }
                    }
                }
            }
        }
    }
    noting?.let { HighlightSheet(id, it) { noting = null } }
    if (isEditing && item != null) NoteEditor(item) { isEditing = false }
}

@Composable private fun Prose(item: Item, markdown: String, detail: ItemDetail?, noteThis: (Noting) -> Unit, tapped: (Highlight) -> Unit) = BoxWithConstraints(Modifier.fillMaxWidth()) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    val isDark = LocalIsDark.current
    val size = with(LocalDensity.current) { 17.sp.toPx() }
    val width = constraints.maxWidth
    val highlights = detail?.highlights.orEmpty()
    val links = detail?.links.orEmpty()
    // They come in together, so the text moves once and not with each of them.
    val pictures by produceState(emptyMap<String, Bitmap>(), markdown) {
        value = coroutineScope { withContext(Dispatchers.Default) { ReaderText.pictures(markdown) }.take(40).map { async { it to store.picture(it, 1600) } }.awaitAll() }
            .mapNotNull { (address, picture) -> picture?.let { address to it } }.toMap()
    }
    val latest by rememberUpdatedState(highlights)
    val text by produceState<Spanned?>(null, markdown, links, pictures, highlights, isDark, size, width) {
        val style = ReaderText.Style(colors.onSurface.toArgb(), colors.onSurfaceVariant.toArgb(), colors.primary.toArgb(), colors.surfaceContainerHighest.copy(alpha = 0.6f).toArgb(),
            (if (isDark) Color(0xFF665312) else Color(0xFFFFE89A)).toArgb(), size, width)
        value = withContext(Dispatchers.Default) {
            ReaderText(style, open = { navigator.follow(it, context) }, tap = { id -> latest.firstOrNull { it.id == id }?.let(tapped) }).write(markdown, links, pictures, highlights)
        }
    }
    val onHighlight: (TextView, Boolean) -> Unit = { view, withNote ->
        ReaderText.quote(view.text as Spanned, minOf(view.selectionStart, view.selectionEnd), maxOf(view.selectionStart, view.selectionEnd))?.let { (quote, prefix) ->
            if (withNote) noteThis(Noting(null, quote, prefix)) else store.highlight(item.id, quote, prefix)
        }
    }
    AndroidView({ TextView(it).apply {
        setTextIsSelectable(true)
        movementMethod = LinkMovementMethod.getInstance()
        setLineSpacing(0f, 1.3f)
        highlightColor = colors.primary.copy(alpha = 0.3f).toArgb()
        breakStrategy = android.graphics.text.LineBreaker.BREAK_STRATEGY_SIMPLE
        if (item.type != ItemType.Note) customSelectionActionModeCallback = HighlightActions(this, onHighlight)
    } }, Modifier.fillMaxWidth().testTag("text")) { view ->
        view.setTextSize(TypedValue.COMPLEX_UNIT_PX, size)
        view.setTextColor(colors.onSurface.toArgb())
        if (view.tag !== text) { view.tag = text; view.text = text }
    }
}

/** Puts highlighting first among what Android offers for selected text. */
private class HighlightActions(private val view: TextView, private val act: (TextView, Boolean) -> Unit) : ActionMode.Callback {
    private val plain = View.generateViewId()
    private val noted = View.generateViewId()
    override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
        menu.add(Menu.NONE, plain, 0, R.string.highlight).setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
        menu.add(Menu.NONE, noted, 1, R.string.add_a_note)
        return true
    }
    override fun onPrepareActionMode(mode: ActionMode, menu: Menu) = false
    override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean {
        if (item.itemId != plain && item.itemId != noted) return false
        act(view, item.itemId == noted)
        mode.finish()
        return true
    }
    override fun onDestroyActionMode(mode: ActionMode) = Unit
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun HighlightSheet(item: String, noting: Noting, close: () -> Unit) {
    val store = LocalStore.current
    var note by remember { mutableStateOf(noting.note) }
    ModalBottomSheet(close, containerColor = MaterialTheme.colorScheme.surfaceContainerHigh) {
        ClearBars()
        Column(Modifier.padding(horizontal = 24.dp).padding(bottom = 24.dp), Arrangement.spacedBy(16.dp)) {
            Text(noting.quote, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 6, overflow = TextOverflow.Ellipsis)
            OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth().testTag("highlight-note"), label = { Text(stringResource(R.string.note)) }, minLines = 3, shape = RoundedCornerShape(16.dp))
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End)) {
                if (noting.id != null) TextButton({
                    store.make(Change.RemoveHighlight(noting.id, item), Words(R.string.highlight_removed))
                    close()
                }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text(stringResource(R.string.remove)) }
                Button({
                    if (noting.id == null) store.highlight(item, noting.quote, noting.prefix, note) else if (note != noting.note) store.make(Change.NoteHighlight(noting.id, item, note), Words(R.string.just_saved))
                    close()
                }) { Text(stringResource(R.string.save)) }
            }
        }
    }
}

/** An image that opens to the whole screen, to look at closely. */
@Composable private fun ZoomablePicture(address: String, title: String) {
    var isOpen by remember { mutableStateOf(false) }
    Picture(address, Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).clickable { isOpen = true }.semantics { contentDescription = title }, Pictures.LARGE, fits = true)
    if (isOpen) Dialog({ isOpen = false }, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        var scale by remember { mutableFloatStateOf(1f) }
        var offset by remember { mutableStateOf(Offset.Zero) }
        Box(Modifier.fillMaxSize().background(Color.Black)
            .pointerInput(Unit) { detectTransformGestures { _, pan, zoom, _ -> scale = (scale * zoom).coerceIn(1f, 6f); offset = if (scale == 1f) Offset.Zero else offset + pan } }
            .pointerInput(Unit) { detectTapGestures(onDoubleTap = { scale = if (scale > 1f) 1f else 2.5f; offset = Offset.Zero }) }) {
            Picture(address, Modifier.fillMaxSize().graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y), Pictures.LARGE, fits = true)
            IconAction(Symbols.close, R.string.close, Modifier.safeDrawingPadding().padding(8.dp), Color.White) { isOpen = false }
        }
    }
}

@Composable private fun Pdf(address: String) {
    val store = LocalStore.current
    var pages by remember { mutableStateOf<PdfPages?>(null) }
    var isBroken by remember { mutableStateOf(false) }
    LaunchedEffect(address) {
        val file = try { store.file(address) } catch (_: ApiError) { null }
        pages = file?.let { withContext(Dispatchers.IO) { runCatching { PdfPages(PdfRenderer(ParcelFileDescriptor.open(it, ParcelFileDescriptor.MODE_READ_ONLY))) }.getOrNull() } }
        isBroken = pages == null
    }
    DisposableEffect(Unit) { onDispose { pages?.close() } }
    val open = pages
    if (isBroken) Nothing(Symbols.pdf, stringResource(R.string.couldnt_open_this_pdf))
    else if (open == null) Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
    else BoxWithConstraints(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        val width = constraints.maxWidth.coerceAtMost(2000)
        LazyColumn(Modifier.fillMaxSize().testTag("pdf"), contentPadding = WindowInsets.navigationBars.asPaddingValues(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(open.count) { index ->
                val page by produceState<Bitmap?>(null, index, width) { value = withContext(Dispatchers.IO) { open.draw(index, width) } }
                page?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxWidth()) } ?: Box(Modifier.fillMaxWidth().aspectRatio(0.72f).background(Color.White))
            }
        }
    }
}

/** A PDF opens one page at a time, and not from two threads. */
private class PdfPages(private val renderer: PdfRenderer) {
    val count = renderer.pageCount
    private var isClosed = false
    @Synchronized fun draw(index: Int, width: Int): Bitmap? = if (isClosed) null else renderer.openPage(index).use { page ->
        createBitmap(width, maxOf(1, width * page.height / page.width)).also {
            it.eraseColor(android.graphics.Color.WHITE)
            page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        }
    }
    @Synchronized fun close() { isClosed = true; renderer.close() }
}
