package com.praveenjuge.aruvi

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.util.LruCache
import com.praveenjuge.aruvi.kit.ApiError
import com.praveenjuge.aruvi.kit.Client
import com.praveenjuge.aruvi.kit.Disk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** Fetches pictures, makes them no bigger than they show, and keeps them for offline. */
class Pictures(private val disk: Disk) {
    private val memory = object : LruCache<String, Bitmap>(60 shl 20) { override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount }
    private val loading = ConcurrentHashMap<String, Mutex>()

    fun ready(address: String, client: Client, size: Int): Bitmap? = memory[key(address, client, size)]
    private fun key(address: String, client: Client, size: Int) = "${client.origin}|$address|$size"

    suspend fun load(address: String, client: Client, size: Int): Bitmap? {
        val key = key(address, client, size)
        memory[key]?.let { return it }
        // Several places often want the same one at once.
        return loading.getOrPut(address) { Mutex() }.withLock {
            memory[key] ?: withContext(Dispatchers.IO) {
                val file = disk.picture(client.origin, address)
                if (!file.exists()) try { client.download(address, file) } catch (_: ApiError) { return@withContext null }
                read(file, size) ?: null.also { file.delete() }
            }?.also { memory.put(key, it) }
        }
    }

    /** The file as it came, for what isn't a picture. */
    suspend fun file(address: String, client: Client): File = withContext(Dispatchers.IO) {
        disk.picture(client.origin, address).also { if (!it.exists()) client.download(address, it) }
    }

    fun forget() = memory.evictAll()

    /** Reads only as much of a picture as it needs, so a huge one can't fill the memory. */
    private fun read(file: File, size: Int): Bitmap? = runCatching {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
            val scale = size.toFloat() / maxOf(info.size.width, info.size.height)
            if (scale < 1) decoder.setTargetSize(maxOf(1, (info.size.width * scale).toInt()), maxOf(1, (info.size.height * scale).toInt()))
        }
    }.getOrNull()

    companion object {
        const val SMALL = 800
        const val LARGE = 2400
    }
}
