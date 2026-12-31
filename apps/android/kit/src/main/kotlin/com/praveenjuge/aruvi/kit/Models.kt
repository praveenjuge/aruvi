package com.praveenjuge.aruvi.kit

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.roundToInt

/** Reads leniently: a field or a value an older or newer Aruvi has never stops the rest from showing. */
val json = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    explicitNulls = false
    encodeDefaults = true
}

/** A list without the entries that can't be read. */
open class Lossy<T>(private val each: KSerializer<T>) : KSerializer<List<T>> {
    private val list = ListSerializer(each)
    override val descriptor = list.descriptor
    override fun serialize(encoder: Encoder, value: List<T>) = list.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): List<T> {
        decoder as JsonDecoder
        return (decoder.decodeJsonElement() as? JsonArray).orEmpty().mapNotNull { runCatching { decoder.json.decodeFromJsonElement(each, it) }.getOrNull() }
    }
}

@Serializable enum class ItemType {
    @SerialName("link") Link, @SerialName("note") Note, @SerialName("image") Image, @SerialName("pdf") Pdf, @SerialName("other") Other;

    companion object { val known = listOf(Link, Note, Image, Pdf) }
}

@Serializable enum class ItemState { @SerialName("active") Active, @SerialName("archived") Archived, @SerialName("trashed") Trashed }

@Serializable enum class ItemSort(val word: String) { Oldest("oldest"), Title("title"), Site("site"), Updated("updated") }

@Serializable data class ItemTag(val name: String, val addedBy: String = "person")
@Serializable data class ItemFile(val id: String, val mimeType: String = "application/octet-stream", val size: Double = 0.0, val name: String? = null)

private object Tags : Lossy<ItemTag>(ItemTag.serializer())
private object Highlights : Lossy<Highlight>(Highlight.serializer())
private object Links : Lossy<ItemLink>(ItemLink.serializer())
private object Items : Lossy<Item>(Item.serializer())

@Serializable data class Item(
    val id: String,
    val type: ItemType = ItemType.Other,
    val url: String? = null,
    val title: String = "",
    val summary: String? = null,
    val note: String = "",
    val previewImageUrl: String? = null,
    val coverUrl: String? = null,
    val faviconUrl: String? = null,
    val siteName: String? = null,
    val state: ItemState = ItemState.Active,
    val readLaterAt: Long? = null,
    val pinnedAt: Long? = null,
    val remindAt: Long? = null,
    val folderId: String? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val savedAt: Long = 0,
    @Serializable(with = Tags::class) val tags: List<ItemTag> = emptyList(),
    val fetchStatus: String = "ok",
    val wordCount: Double? = null,
    val brokenAt: Long? = null,
    val file: ItemFile? = null
) {
    val webUrl get() = Address.web(url)

    val site: String? get() = siteName?.ifEmpty { null } ?: webUrl?.substringAfter("://")?.substringBefore("/")?.substringBefore(":")?.removePrefix("www.")

    /** Its title, or the best there is: a file's name, the first words of a note, or a page's address. */
    val displayTitle: String? get() =
        sequenceOf(title, file?.name, note.lineSequence().map(::plain).firstOrNull { it.isNotEmpty() }, url).mapNotNull { it?.trim() }.firstOrNull { it.isNotEmpty() }

    val minutes: Int? get() = wordCount?.takeIf { type == ItemType.Link && it > 0 }?.let { maxOf(1, (it / 230).roundToInt()) }

    /** Whether the reader has something to show. A page Aruvi is still fetching might. */
    val isReadable get() = type != ItemType.Link || (wordCount ?: 0.0) > 0 || fetchStatus == "pending"

    /** What to show with a title: the summary, or a note without its markdown and the line its title repeats. */
    val blurb: String get() {
        summary?.ifEmpty { null }?.let { return it }
        val lines = note.trim().lines()
        val rest = if (plain(lines.first()) == displayTitle?.let(::plain)) lines.drop(1) else lines
        return plain(rest.joinToString(" ")).take(220)
    }

    /** The picture that stands for it: an image under the Aruvi's own address, or anywhere on the web. */
    val picture: String? get() = file?.takeIf { type == ItemType.Image }?.let { "/api/v1/files/${it.id}" } ?: coverUrl ?: previewImageUrl

    private fun plain(text: String) = text.replace(Regex("""[#*_>`\[\]]"""), "").replace(Regex("""\s+"""), " ").trim()

    companion object {
        /** An item made here, before the server has it. */
        fun new(id: String, type: ItemType, url: String? = null, title: String = "", note: String = "", now: Long = System.currentTimeMillis()) =
            Item(id, type, url, title, note = note, createdAt = now, updatedAt = now, savedAt = now, fetchStatus = if (type == ItemType.Link) "pending" else "skipped")
    }
}

@Serializable data class Highlight(val id: String, val itemId: String = "", val quote: String, val prefix: String = "", val note: String = "", val createdAt: Long = 0)

/** Highlights from the whole library, each with what it's from. */
@Serializable data class HighlightPage(val highlights: List<Entry> = emptyList(), val nextOffset: Int? = null) {
    @Serializable data class Source(val title: String? = null, val url: String? = null)
    @Serializable data class Entry(val id: String, val itemId: String = "", val quote: String, val note: String = "", val item: Source? = null) {
        val from get() = listOfNotNull(item?.title, item?.url).firstOrNull { it.isNotEmpty() }.orEmpty()
    }
}

/** An old save to look at again, and how many there are. */
@Serializable data class ShuffledItem(val items: List<Item> = emptyList(), val left: Int = 0)

/** An item a note names with `[[title]]`. */
@Serializable data class ItemLink(val label: String, val item: Target? = null) {
    @Serializable data class Target(val id: String)
}

/** One item with its text, as the reader shows it and as it's kept for offline. The server sends it as one flat object. */
@Serializable(with = ItemDetail.Flat::class) data class ItemDetail(
    val item: Item,
    val content: String? = null,
    val highlights: List<Highlight> = emptyList(),
    val links: List<ItemLink> = emptyList()
) {
    @Serializable private data class Rest(
        val content: String? = null,
        @Serializable(with = Highlights::class) val highlights: List<Highlight> = emptyList(),
        @Serializable(with = Links::class) val links: List<ItemLink> = emptyList()
    )

    internal object Flat : KSerializer<ItemDetail> {
        override val descriptor = JsonObject.serializer().descriptor
        override fun deserialize(decoder: Decoder): ItemDetail {
            decoder as JsonDecoder
            val all = decoder.decodeJsonElement()
            val rest = decoder.json.decodeFromJsonElement(Rest.serializer(), all)
            return ItemDetail(decoder.json.decodeFromJsonElement(Item.serializer(), all), rest.content, rest.highlights, rest.links)
        }
        override fun serialize(encoder: Encoder, value: ItemDetail) {
            encoder as JsonEncoder
            val rest = encoder.json.encodeToJsonElement(Rest.serializer(), Rest(value.content, value.highlights, value.links)).jsonObject
            encoder.encodeJsonElement(JsonObject(encoder.json.encodeToJsonElement(Item.serializer(), value.item).jsonObject + rest))
        }
    }
}

@Serializable data class ItemPage(@Serializable(with = Items::class) val items: List<Item> = emptyList(), val total: Int = items.size, val nextOffset: Int? = null)

@Serializable data class Folder(val id: String, val name: String = "", val parentId: String? = null, val query: String? = null, val itemCount: Int = 0) {
    /** One with a saved search. Nothing can be filed in it. */
    val isSmart get() = query != null
}

data class FolderRow(val folder: Folder, val depth: Int)

/** Every folder under its parent, in order. One whose parent is missing still shows, at the top level. */
fun List<Folder>.tree(filing: Boolean = false): List<FolderRow> {
    val shown = if (filing) filterNot { it.isSmart } else this
    val ids = shown.mapTo(HashSet()) { it.id }
    val children = shown.groupBy { it.parentId?.takeIf(ids::contains) }
    val rows = mutableListOf<FolderRow>()
    val seen = HashSet<String>()
    fun walk(parent: String?, depth: Int) {
        for (folder in children[parent].orEmpty()) if (seen.add(folder.id)) {
            rows += FolderRow(folder, depth)
            walk(folder.id, depth + 1)
        }
    }
    walk(null, 0)
    return rows
}

/** Where a folder is, from the top: "Trips / Japan". */
fun List<Folder>.path(id: String): String {
    val byId = associateBy { it.id }
    return generateSequence(byId[id]) { it.parentId?.let(byId::get) }.take(20).toList().reversed().joinToString(" / ") { it.name }
}

/** A folder and everything in it, which it can't be moved into. */
fun List<Folder>.inside(id: String): Set<String> {
    val all = mutableSetOf(id)
    while (all.addAll(filter { it.parentId in all }.map { it.id })) Unit
    return all
}

/** A folder's colour comes from its id, the same way as on the web (`apps/web/src/components/Folders.ts`). */
enum class Tone {
    Blue, Violet, Amber, Teal, Rose, Orange;

    companion object {
        fun ofFolder(id: String): Tone {
            // JavaScript reads the first half of a letter that takes two.
            val sum = id.codePoints().toArray().fold(0u) { sum, letter -> sum * 31u + Character.toChars(letter).first().code.toUInt() }
            return entries[(sum % entries.size.toUInt()).toInt()]
        }
    }
}

@Serializable data class TagSummary(val name: String, val personCount: Int = 0, val aiCount: Int = 0) {
    val count get() = personCount + aiCount
}

/** Strict about its two words, since they're how the app tells an Aruvi from any other site. */
@Serializable data class SessionInfo(val registration: String, val email: String) {
    /** `admin` while nobody has an account yet, then `open` or `closed`. */
    val isNew get() = registration == "admin"
    val canRegister get() = registration == "open" || isNew
    val emailWorks get() = email != "missing"
}

@Serializable data class LibraryEvent(val kind: String = "", val ids: List<String> = emptyList())

/** Somewhere someone is signed in. */
@Serializable data class Device(val id: String, val device: String = "", val lastActiveAt: Long = 0, val current: Boolean = false)

/** How much room a library takes, in bytes. */
@Serializable data class StorageUsage(
    val items: Usage = Usage(), val files: Usage = Usage(), val snapshots: Usage = Usage(), val text: Usage = Usage(),
    val searchIndex: Long = 0, val trash: Usage = Usage(), val total: Long = 0, val room: Room = Room()
) {
    enum class Kind { Files, Snapshots, Text, Items }
    @Serializable data class Usage(val count: Int = 0, val bytes: Long = 0)
    /** Room for files. There's a limit only when the owner set one. */
    @Serializable data class Room(val used: Long = 0, val limit: Long? = null)

    /** What the total is made of. The trash is inside these. */
    val parts get() = listOf(Kind.Files to files.bytes, Kind.Snapshots to snapshots.bytes, Kind.Text to text.bytes, Kind.Items to items.bytes + searchIndex)
}

/** A change to the library, and whether it can be taken back. */
@Serializable data class ActivityEntry(
    val id: String, @SerialName("actorKind") val actor: Actor = Actor.System, val clientName: String? = null, val summary: String = "", val reason: String? = null,
    val itemIds: List<String> = emptyList(), val canUndo: Boolean = false, val canRedo: Boolean = false, val undoneAt: Long? = null, val createdAt: Long = 0
) {
    @Serializable enum class Actor(val word: String) { @SerialName("person") Person("person"), @SerialName("agent") Agent("agent"), @SerialName("system") System("system") }

    /** The item it was about, when it was just one. */
    val itemId get() = itemIds.singleOrNull()
    /** Whether what's on offer is to make the change again, and nothing when neither way is. */
    val again get() = if (canRedo) true else if (canUndo) false else null
}

private object Entries : Lossy<ActivityEntry>(ActivityEntry.serializer())
@Serializable data class ActivityPage(@Serializable(with = Entries::class) val entries: List<ActivityEntry> = emptyList(), val nextOffset: Int? = null)

/** The days changes were made on, newest first. */
fun List<ActivityEntry>.byDay(zone: ZoneId = ZoneId.systemDefault()): List<Pair<LocalDate, List<ActivityEntry>>> =
    groupBy { Instant.ofEpochMilli(it.createdAt).atZone(zone).toLocalDate() }.toList().sortedByDescending { it.first }
