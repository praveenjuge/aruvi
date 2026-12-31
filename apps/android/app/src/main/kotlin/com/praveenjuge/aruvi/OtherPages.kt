package com.praveenjuge.aruvi

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.*
import kotlinx.coroutines.launch

/** A page of boxes under a title. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun BoxesPage(title: String, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxSize()) {
    TopAppBar({ Text(title) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background))
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(16.dp), content = content)
    }
}

@Composable fun Boxed(title: String? = null, content: @Composable ColumnScope.() -> Unit) = Column {
    if (title != null) Text(title, Modifier.padding(start = 16.dp, bottom = 8.dp).semantics { heading() }, MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.titleSmall)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(Shade.card), content = content)
}

@Composable fun BoxRow(title: String, icon: ImageVector, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, count: Int = 0, depth: Int = 0, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 56.dp).padding(start = (16 + depth * 20).dp, end = 16.dp, top = 8.dp, bottom = 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        Symbol(icon, tint = tint)
        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (count > 0) Text("$count", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }

@Composable fun ExplorePage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    BoxesPage(stringResource(R.string.explore)) {
        Boxed { for (place in listOf(Place.Fixed.Later, Place.Fixed.Pinned, Place.Fixed.Reminders)) BoxRow(stringResource(place.label), place.icon, MaterialTheme.colorScheme.primary) { navigator.go(place) } }
        if (store.folders.isNotEmpty()) Boxed(stringResource(R.string.folders)) {
            for ((folder, depth) in store.folders.tree()) BoxRow(folder.name, if (folder.isSmart) Symbols.folderSearch else Symbols.folder, Tone.ofFolder(folder.id).color, folder.itemCount, depth) { navigator.go(Place.InFolder(folder.id)) }
        }
        if (store.tags.isNotEmpty()) Boxed(stringResource(R.string.tags)) {
            for (tag in store.tags.sortedByDescending { it.count }.take(12)) BoxRow(tag.name, Symbols.tag, count = tag.count) { navigator.go(Place.Tagged(tag.name)) }
        }
        Boxed { for (place in listOf(Place.Fixed.Archive, Place.Fixed.Trash)) BoxRow(stringResource(place.label), place.icon) { navigator.go(place) } }
    }
}

@Composable fun AddPage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    var text by rememberSaveable { mutableStateOf("") }
    BoxesPage(stringResource(R.string.add)) {
        TextField(text, { text = it }, Modifier.fillMaxWidth().testTag("new"), placeholder = { Text(stringResource(R.string.paste_a_link_or_write_a_note)) }, minLines = 5, shape = RoundedCornerShape(20.dp),
            colors = TextFieldDefaults.colors(focusedContainerColor = Shade.card, unfocusedContainerColor = Shade.card, focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent))
        Button({
            val typed = text.trim()
            if (Address.isLink(typed)) store.make(Change.SaveLink(newId(), typed), Words(R.string.link_saved)) else store.make(Change.SaveNote(newId(), typed), Words(R.string.note_saved))
            text = ""
            navigator.go(Tab.Everything)
        }, Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("save"), text.isNotBlank()) { Text(stringResource(R.string.save), style = MaterialTheme.typography.titleMedium) }
    }
}

@Composable fun SettingsPage(session: Session) {
    val store = LocalStore.current
    val scope = rememberCoroutineScope()
    var isLeaving by remember { mutableStateOf(false) }
    BoxesPage(stringResource(R.string.settings)) {
        Boxed {
            Row(Modifier.padding(16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Symbol(Symbols.user, tint = MaterialTheme.colorScheme.primary)
                Column {
                    Text(store.account.email, style = MaterialTheme.typography.bodyLarge)
                    Text(store.account.origin.substringAfter("://"), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                }
            }
            BoxRow(stringResource(R.string.sign_out), Symbols.logout, MaterialTheme.colorScheme.error) { isLeaving = true }
        }
    }
    if (isLeaving) AlertDialog({ isLeaving = false }, {
        TextButton({ isLeaving = false; scope.launch { session.signOut() } }) { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.error) }
    }, dismissButton = { TextButton({ isLeaving = false }) { Text(stringResource(R.string.cancel)) } }, title = { Text(stringResource(R.string.sign_out_question)) },
        text = { Text(stringResource(R.string.everything_kept_on_this_device_goes_your_library_stays)) })
}
