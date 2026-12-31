package com.praveenjuge.aruvi.kit

import kotlinx.serialization.Serializable
import java.io.File
import java.security.MessageDigest

/** What stays on the device of the library. */
class Disk(val root: File) {
    val outbox = File(root, "outbox")
    private val details = File(root, "details")
    private val pictures = File(root, "pictures")
    private val library = File(root, "library.json")
    private val storage = File(root, "storage.json")

    init { make() }
    private fun make() { for (folder in listOf(root, outbox, details, pictures)) folder.mkdirs() }

    /** The lists as they were last seen. */
    @Serializable data class Library(
        val items: Map<String, Item> = emptyMap(), val lists: Map<String, List<String>> = emptyMap(),
        val folders: List<Folder> = emptyList(), val tags: List<TagSummary> = emptyList()
    )

    fun library(): Library = runCatching { json.decodeFromString<Library>(library.readText()) }.getOrDefault(Library())
    fun keep(new: Library) = library.replaceWith(json.encodeToString(new))

    /** How much room the library took on the server when it was last asked. */
    @Serializable data class Storage(val usage: StorageUsage, val keepsSnapshots: Boolean)
    fun storage(): Storage? = runCatching { json.decodeFromString<Storage>(storage.readText()) }.getOrNull()
    fun keep(new: Storage) = storage.replaceWith(json.encodeToString(new))

    fun detail(id: String): ItemDetail? = runCatching { json.decodeFromString<ItemDetail>(detailFile(id).readText()) }.getOrNull()
    fun keep(detail: ItemDetail) = detailFile(detail.item.id).replaceWith(json.encodeToString(detail))
    fun hasDetail(id: String) = detailFile(id).exists()
    // Ids are UUIDs, but they come from a server, and this one becomes a path.
    private fun detailFile(id: String) = File(details, id.filter { it.isLetterOrDigit() || it == '-' } + ".json")

    /** Keeps the text of `wanted` and of the items opened most recently, and lets the rest go. */
    fun trimDetails(wanted: Set<String>, recent: Int = 100) {
        details.listFiles().orEmpty().filter { it.nameWithoutExtension !in wanted }.sortedByDescending { it.lastModified() }.drop(recent).forEach { it.delete() }
    }

    fun picture(origin: String, address: String): File =
        File(pictures, MessageDigest.getInstance("SHA-256").digest("$origin|$address".toByteArray()).joinToString("") { "%02x".format(it) })

    /** Lets the oldest pictures go once they take up more than `limit` bytes. */
    fun trimPictures(limit: Long = 150L shl 20) {
        var used = 0L
        for (file in pictures.listFiles().orEmpty().sortedByDescending { it.lastModified() }) {
            used += file.length()
            if (used > limit) file.delete()
        }
    }

    val size get() = root.walk().filter { it.isFile }.sumOf { it.length() }

    /** Everything this device holds of the library. Signing out ends here. */
    fun wipe() {
        root.listFiles().orEmpty().forEach { it.deleteRecursively() }
        make()
    }
}
