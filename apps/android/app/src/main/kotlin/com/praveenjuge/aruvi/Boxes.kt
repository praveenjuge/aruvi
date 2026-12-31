package com.praveenjuge.aruvi

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** The bar over a page, with a way back when there's somewhere to go back to. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun PageBar(title: String, back: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) = TopAppBar(
    { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) }, navigationIcon = { if (back != null) IconAction(Symbols.back, R.string.back, onClick = back) }, actions = actions,
    colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
)

/** Boxes under each other, no wider than reads well. */
@Composable fun Boxes(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(16.dp), content = content)
    }

/** A page of boxes under a title. */
@Composable fun BoxesPage(title: String, back: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxSize()) {
    PageBar(title, back, actions)
    Boxes(Modifier.weight(1f).imePadding(), content)
}

@Composable fun BoxTitle(title: String, modifier: Modifier = Modifier, action: @Composable () -> Unit = {}) =
    Row(modifier.fillMaxWidth().padding(start = 16.dp, bottom = 8.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(title, Modifier.semantics { heading() }, MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.titleSmall)
        action()
    }

/** Goes at the end of a title. A finger gets its 48 dp, and the title stays as close to its box as any other. */
@Composable fun TitleAction(@StringRes name: Int, modifier: Modifier = Modifier, onClick: () -> Unit) = Text(
    stringResource(name), modifier.layout { text, room ->
        val placed = text.measure(room)
        val height = 20.dp.roundToPx()
        layout(placed.width, height) { placed.place(0, (height - placed.height) / 2) }
    }.clip(CircleShape).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).wrapContentHeight().padding(horizontal = 16.dp),
    MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge
)

@Composable fun Boxed(title: String? = null, action: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) = Column {
    if (title != null) BoxTitle(title, action = action)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(Shade.card), content = content)
}

/** A row that does something. What it's set to sits at its end, or under its name when the text is large. */
@Composable fun BoxRow(
    title: String, icon: ImageVector, modifier: Modifier = Modifier, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, count: Int = 0, value: String? = null, below: String? = null, depth: Int = 0,
    enabled: Boolean = true, onLongClick: (() -> Unit)? = null, end: @Composable () -> Unit = {}, onClick: (() -> Unit)? = null
) = Row(
    (if (onClick == null) modifier.semantics(mergeDescendants = true) {} else modifier.combinedClickable(enabled, onLongClickLabel = if (onLongClick == null) null else stringResource(R.string.item_actions), onLongClick = onLongClick, onClick = onClick))
        .fillMaxWidth().heightIn(min = 56.dp).padding(start = (16 + depth * 20).dp, end = 16.dp, top = 8.dp, bottom = 8.dp),
    Arrangement.spacedBy(16.dp), Alignment.CenterVertically
) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Symbol(icon, tint = if (enabled) tint else tint.copy(alpha = 0.4f))
    Column(Modifier.weight(1f)) {
        Text(title, color = if (enabled) Color.Unspecified else quiet.copy(alpha = 0.6f), style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (below != null) Text(below, color = quiet, style = MaterialTheme.typography.bodyMedium)
        if (value != null && isLargeText) Text(value, color = quiet, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
    if (value != null && !isLargeText) Text(value, Modifier.widthIn(max = 200.dp), quiet, textAlign = TextAlign.End, maxLines = 2, overflow = TextOverflow.Ellipsis)
    if (count > 0) Text("$count", color = quiet)
    end()
}

/** What there is to say about the box above it. */
@Composable fun BoxNote(text: String, modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.onSurfaceVariant) =
    Text(text, modifier.padding(start = 16.dp, top = 8.dp, end = 16.dp), color, style = MaterialTheme.typography.bodySmall)

/** A row that's set to one of a few things, from a menu at its end. */
@Composable fun PickRow(title: String, icon: ImageVector, value: String, tag: String, choices: @Composable ColumnScope.(close: () -> Unit) -> Unit) = Box {
    var isOpen by remember { mutableStateOf(false) }
    BoxRow(title, icon, Modifier.testTag(tag), value = value) { isOpen = true }
    Box(Modifier.align(Alignment.BottomEnd)) { AppMenu(isOpen, { isOpen = false }) { choices { isOpen = false } } }
}

/** Asks before something that can't be taken back. */
@Composable fun Ask(@StringRes title: Int, text: String, @StringRes act: Int, close: () -> Unit, onAct: () -> Unit) = AlertDialog(
    close, { TextButton({ close(); onAct() }, Modifier.testTag("confirm")) { Text(stringResource(act), color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton(close) { Text(stringResource(R.string.cancel)) } }, title = { Text(stringResource(title)) }, text = { Text(text) }
)

/** Asks for a name, with the one it has to start from. */
@Composable fun AskName(@StringRes title: Int, @StringRes label: Int, name: String = "", text: String? = null, close: () -> Unit, save: (String) -> Unit) {
    var typed by remember { mutableStateOf(TextFieldValue(name, TextRange(0, name.length))) }
    val focus = remember { FocusRequester() }
    val finish = { if (typed.text.isNotBlank()) { close(); typed.text.trim().let { if (it != name) save(it) } } }
    LaunchedEffect(Unit) { focus.requestFocus() }
    AlertDialog(close, { TextButton(finish, Modifier.testTag("confirm"), typed.text.isNotBlank()) { Text(stringResource(R.string.save)) } },
        dismissButton = { TextButton(close) { Text(stringResource(R.string.cancel)) } }, title = { Text(stringResource(title)) }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(typed, { typed = it }, Modifier.fillMaxWidth().focusRequester(focus).testTag("name"), label = { Text(stringResource(label)) }, singleLine = true, shape = RoundedCornerShape(12.dp),
                    keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Done), keyboardActions = KeyboardActions { finish() })
                if (text != null) Text(text)
            }
        })
}
