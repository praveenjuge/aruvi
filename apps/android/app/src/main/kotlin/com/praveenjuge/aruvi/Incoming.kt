package com.praveenjuge.aruvi

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.IntentCompat
import com.praveenjuge.aruvi.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/** What comes in from elsewhere: a file someone picked, or whatever another app shared. */
object Incoming {
    sealed interface Result
    data class Taken(val file: String, val name: String, val mime: String) : Result {
        fun change(folder: String? = null, tags: List<String> = emptyList()) = Change.SaveFile(newId(), file, name, mime, tags = tags, folder = folder)
    }
    data class Refused(val why: Words) : Result

    /** Copies a file in. A photo in a format browsers don't show goes as a JPEG. */
    suspend fun take(uri: Uri, context: Context, store: Store): Result = withContext(Dispatchers.IO) {
        val files = context.contentResolver
        runCatching {
            val name = files.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
                // Android's photo picker gives a number in place of the name.
                ?.takeUnless { name -> name.substringBeforeLast(".").all { it.isDigit() } } ?: context.getString(R.string.photo)
            val head = files.openInputStream(uri)?.use { it.readNBytes(FileKind.HEAD) } ?: return@runCatching null
            val known = FileKind.of(head)
            val source = if (known != null) files.openInputStream(uri) else jpeg(uri, context)?.inputStream()
            val kind = known ?: FileKind.Jpeg
            val file = (source ?: return@runCatching Refused(Words(R.string.only_images_and_pdfs_can_be_saved))).use(store::keepFile)
            if (file == null) Refused(Words(R.string.files_can_be_at_most_50_mb)) else Taken(file, "${name.substringBeforeLast(".")}.${kind.ending}", kind.mime)
        }.getOrNull() ?: Refused(Words(R.string.something_went_wrong_please_try_again))
    }

    private fun jpeg(uri: Uri, context: Context): ByteArray? = runCatching {
        val picture = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val scale = 6000f / maxOf(info.size.width, info.size.height)
            if (scale < 1) decoder.setTargetSize((info.size.width * scale).toInt(), (info.size.height * scale).toInt())
        }
        ByteArrayOutputStream().also { picture.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
    }.getOrNull()

    /** What another app shared, ready to save. It's empty when there's nothing the library takes. */
    suspend fun shared(intent: Intent, context: Context, store: Store): Pair<List<Change.Save>, Words?> {
        val files = when (intent.action) {
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        // Another app could name one of Aruvi's own files, which only Aruvi can read.
        }.filter { it.scheme == "content" && it.authority?.startsWith(context.packageName) != true }.take(20)
        if (files.isNotEmpty()) {
            val results = files.map { take(it, context, store) }
            return results.filterIsInstance<Taken>().map { it.change() } to results.filterIsInstance<Refused>().firstOrNull()?.why
        }
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        if (text.isEmpty()) return emptyList<Change.Save>() to null
        // Many apps share a link with a few words around it.
        val link = Address.link(text) ?: return listOf(Change.SaveNote(newId(), text)) to null
        return listOf(Change.SaveLink(newId(), link)) to null
    }
}
