package com.praveenjuge.aruvi

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import kotlinx.coroutines.launch
import java.io.File

/** Saves something new: a link, a note, photos or a PDF. */
@Composable fun AddPage() {
    val store = LocalStore.current
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    var folder by rememberSaveable { mutableStateOf<String?>(null) }
    var tags by rememberSaveable { mutableStateOf(listOf<String>()) }
    var isReading by remember { mutableStateOf(false) }
    var shot by rememberSaveable { mutableStateOf<String?>(null) }

    // Ready for the next one. The message at the bottom says it was saved.
    fun finish() { text = ""; folder = null; tags = emptyList(); focus.clearFocus() }
    fun save(files: List<Uri>) {
        if (files.isEmpty()) return
        scope.launch {
            isReading = true
            var isSaved = false
            for (file in files) when (val taken = Incoming.take(file, context, store)) {
                is Incoming.Taken -> { store.make(taken.change(folder, tags), Words(R.string.file_saved)); isSaved = true }
                is Incoming.Refused -> store.toast = Store.Toast(taken.why)
            }
            isReading = false
            // Words that were typed but not saved stay.
            if (isSaved && text.isEmpty()) finish()
        }
    }
    val pickPhotos = rememberLauncherForActivityResult(PickMultipleVisualMedia(20)) { save(it) }
    val pickFiles = rememberLauncherForActivityResult(OpenMultipleDocuments()) { save(it) }
    val takePhoto = rememberLauncherForActivityResult(TakePicture()) { isTaken -> shot?.let { if (isTaken) save(listOf(photo(it, context))) } }

    BoxesPage(stringResource(R.string.add), actions = {
        TextButton({ store.save(text, folder?.let(store::current), tags); finish() }, Modifier.testTag("save"), text.isNotBlank() && !isReading) { Text(stringResource(R.string.save), style = MaterialTheme.typography.titleMedium) }
    }) {
        TextField(text, { text = it }, Modifier.fillMaxWidth().testTag("new"), placeholder = { Text(stringResource(R.string.paste_a_link_or_write_a_note)) }, minLines = 5, maxLines = 12, shape = RoundedCornerShape(20.dp),
            colors = TextFieldDefaults.colors(focusedContainerColor = Shade.card, unfocusedContainerColor = Shade.card, focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent))
        if (isReading) LinearProgressIndicator(Modifier.fillMaxWidth())
        Boxed {
            if (text.isEmpty()) BoxRow(stringResource(R.string.paste), Symbols.paste) { scope.launch { clipboard.getClipEntry()?.clipData?.let { if (it.itemCount > 0) text = it.getItemAt(0).coerceToText(context).toString() } } }
            BoxRow(stringResource(R.string.photos), Symbols.image) { pickPhotos.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }
            BoxRow(stringResource(R.string.take_a_photo), Symbols.camera) {
                val name = "${System.currentTimeMillis()}.jpg"
                shot = name
                runCatching { takePhoto.launch(photo(name, context)) }.onFailure { store.toast = Store.Toast(Words(R.string.something_went_wrong)) }
            }
            BoxRow(stringResource(R.string.pdf_or_image_file), Symbols.pdf) { pickFiles.launch(arrayOf("application/pdf", "image/*")) }
        }
        Boxed { FilingRows(folder?.let(store::current), tags, { folder = store.makeFolder(it) }, { folder = it }) { tags = it } }
    }
}

/** Where the camera puts a photo. Android clears the cache by itself. */
private fun photo(name: String, context: Context): Uri =
    FileProvider.getUriForFile(context, "${context.packageName}.photos", File(context.cacheDir, "photos").apply { mkdirs() }.resolve(name))
