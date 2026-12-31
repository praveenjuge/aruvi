package com.praveenjuge.aruvi.kit

/** Somewhere in the library that lists items. */
sealed interface Place {
    enum class Fixed(val words: String) : Place {
        Everything(""), Later("is:later"), Pinned("is:pinned"), Reminders("is:reminder"), Untagged("is:untagged"),
        Unfiled("is:unfiled"), Broken("is:broken"), Archive("is:archived"), Trash("is:trashed")
    }
    data class InFolder(val id: String) : Place
    data class Tagged(val name: String) : Place

    /** One line that says which it is, for what's kept while the app is away. */
    val code: String get() = when (this) {
        is Fixed -> name
        is InFolder -> "folder:$id"
        is Tagged -> "tag:$name"
    }

    // Made when asked for: Java can get here before it has made `Fixed`, and these would be lists of nothing for good.
    companion object {
        fun of(code: String): Place = when {
            code.startsWith("folder:") -> InFolder(code.removePrefix("folder:"))
            code.startsWith("tag:") -> Tagged(code.removePrefix("tag:"))
            else -> Fixed.entries.firstOrNull { it.name == code } ?: Fixed.Everything
        }

        /** What's kept on the device to look at offline. */
        val main: List<Place> get() = listOf(Fixed.Everything, Fixed.Later, Fixed.Pinned, Fixed.Archive)
        /** What may need a tag, a folder or another look. */
        val loose: List<Fixed> get() = listOf(Fixed.Untagged, Fixed.Unfiled, Fixed.Broken)
    }
}

/** A filter as the server's search reads it. */
fun filterWord(key: String, value: String) = if (value.any { it.isWhitespace() }) "$key:\"$value\"" else "$key:$value"

/** What narrows a list, whether someone is looking through it or searching it. */
data class Narrowing(val type: ItemType? = null, val statuses: Set<Status> = emptySet()) {
    enum class Status(val word: String) { Later("later"), Pinned("pinned"), Highlighted("highlighted"), Reminder("reminder") }
    val isEmpty get() = type == null && statuses.isEmpty()
}

/** A list the server can answer. */
data class ItemQuery(val place: Place, val narrowing: Narrowing = Narrowing(), val text: String = "", val sort: ItemSort? = null) {
    val q: String get() = listOfNotNull(
        when (place) {
            is Place.Fixed -> place.words
            is Place.InFolder -> null
            is Place.Tagged -> filterWord("tag", place.name)
        },
        narrowing.type?.let { "type:${it.name.lowercase()}" },
        *Narrowing.Status.entries.filter(narrowing.statuses::contains).map { "is:${it.word}" }.toTypedArray(),
        text
    ).filter { it.isNotEmpty() }.joinToString(" ")
    val folder get() = (place as? Place.InFolder)?.id
    val key get() = "$q|${folder.orEmpty()}|${sort?.word.orEmpty()}"
    /** Everything in a place, which is what's kept on the device. */
    val isWhole get() = narrowing.isEmpty && text.isEmpty()

    /** Whether an item belongs here, as far as this device can tell. `null` when only the server knows. */
    fun holds(item: Item, folders: List<Folder>): Boolean? = narrows(item, folders)?.let { if (it && text.isNotEmpty()) null else it }

    private fun narrows(item: Item, folders: List<Folder>): Boolean? {
        if (narrowing.type != null && item.type != narrowing.type) return false
        if (Narrowing.Status.Later in narrowing.statuses && item.readLaterAt == null) return false
        if (Narrowing.Status.Pinned in narrowing.statuses && item.pinnedAt == null) return false
        if (Narrowing.Status.Reminder in narrowing.statuses && item.remindAt == null) return false
        val isHere = isIn(item, folders) ?: return null
        // An item doesn't say whether it has highlights.
        return if (isHere && Narrowing.Status.Highlighted in narrowing.statuses) null else isHere
    }

    private fun isIn(item: Item, folders: List<Folder>): Boolean? {
        val isActive = item.state == ItemState.Active
        return when (place) {
            Place.Fixed.Everything -> isActive
            Place.Fixed.Later -> isActive && item.readLaterAt != null
            Place.Fixed.Pinned -> isActive && item.pinnedAt != null
            Place.Fixed.Reminders -> isActive && item.remindAt != null
            Place.Fixed.Untagged -> isActive && item.tags.isEmpty()
            Place.Fixed.Unfiled -> isActive && item.folderId == null
            Place.Fixed.Broken -> isActive && item.brokenAt != null
            Place.Fixed.Archive -> item.state == ItemState.Archived
            Place.Fixed.Trash -> item.state == ItemState.Trashed
            is Place.InFolder -> if (folders.firstOrNull { it.id == place.id }?.isSmart == true) null else isActive && item.folderId == place.id
            is Place.Tagged -> isActive && item.tags.any { it.name == place.name || it.name.startsWith("${place.name}/") }
        }
    }

    /** Finds what it can among the items on this device, for when the server can't be asked. */
    fun finds(item: Item, folders: List<Folder>): Boolean {
        if (narrows(item, folders) != true) return false
        val words = text.split(" ").filter { it.isNotEmpty() && ":" !in it }
        if (words.isEmpty()) return text.isEmpty()
        val written = listOf(item.title, item.note, item.url, item.summary, item.tags.joinToString(" ") { it.name }).joinToString(" ") { it.orEmpty() }
        return words.all { written.contains(it, ignoreCase = true) }
    }
}
