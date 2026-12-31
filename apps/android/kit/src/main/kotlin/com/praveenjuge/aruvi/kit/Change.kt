package com.praveenjuge.aruvi.kit

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.File

/** What to change about items. Nothing means "leave it as it is"; an empty folder and a reminder at 0 clear them. */
@Serializable data class Patch(
    val title: String? = null,
    val note: String? = null,
    val folder: String? = null,
    val addTags: List<String>? = null,
    val removeTags: List<String>? = null,
    val archived: Boolean? = null,
    val readLater: Boolean? = null,
    val pinned: Boolean? = null,
    val remindAt: Long? = null
) {
    val body: Map<String, JsonElement> get() = buildMap {
        title?.let { put("title", JsonPrimitive(it)) }
        note?.let { put("note", JsonPrimitive(it)) }
        folder?.let { put("folderId", if (it.isEmpty()) JsonNull else JsonPrimitive(it)) }
        addTags?.let { put("addTags", words(it)) }
        removeTags?.let { put("removeTags", words(it)) }
        archived?.let { put("archived", JsonPrimitive(it)) }
        readLater?.let { put("readLater", JsonPrimitive(it)) }
        pinned?.let { put("pinned", JsonPrimitive(it)) }
        remindAt?.let { put("remindAt", if (it == 0L) JsonNull else JsonPrimitive(it)) }
    }

    fun on(item: Item, now: Long = System.currentTimeMillis()) = item.copy(
        title = title ?: item.title,
        note = note ?: item.note,
        folderId = if (folder == null) item.folderId else folder.ifEmpty { null },
        tags = item.tags.filterNot { it.name in removeTags.orEmpty() || it.name in addTags.orEmpty() } + addTags.orEmpty().map { ItemTag(it) },
        state = if (archived == null || item.state == ItemState.Trashed) item.state else if (archived) ItemState.Archived else ItemState.Active,
        readLaterAt = if (readLater == null) item.readLaterAt else if (readLater) item.readLaterAt ?: now else null,
        pinnedAt = if (pinned == null) item.pinnedAt else if (pinned) item.pinnedAt ?: now else null,
        remindAt = if (remindAt == null) item.remindAt else remindAt.takeIf { it != 0L }
    )
}

private fun words(all: List<String>) = JsonArray(all.map(::JsonPrimitive))

/** One thing someone did, as it waits to be sent. */
@Serializable sealed interface Change {
    /** Something new. It must never be thrown away because the server wouldn't take it. */
    sealed interface Save : Change {
        val id: String
        val note: String?
        val tags: List<String>
        val folder: String?
    }

    @Serializable @SerialName("saveLink") data class SaveLink(
        override val id: String, val url: String, val title: String? = null, override val note: String? = null,
        override val tags: List<String> = emptyList(), override val folder: String? = null
    ) : Save
    @Serializable @SerialName("saveNote") data class SaveNote(
        override val id: String, override val note: String, override val tags: List<String> = emptyList(), override val folder: String? = null
    ) : Save
    /** `file` is a name in the outbox, which holds the bytes until they're sent. */
    @Serializable @SerialName("saveFile") data class SaveFile(
        override val id: String, val file: String, val name: String, val mime: String, override val note: String? = null,
        override val tags: List<String> = emptyList(), override val folder: String? = null
    ) : Save
    @Serializable @SerialName("update") data class Update(val ids: List<String>, val patch: Patch) : Change
    @Serializable @SerialName("trash") data class Trash(val ids: List<String>) : Change
    @Serializable @SerialName("restore") data class Restore(val ids: List<String>) : Change
    @Serializable @SerialName("deleteForever") data class DeleteForever(val ids: List<String>) : Change
    @Serializable @SerialName("emptyTrash") data object EmptyTrash : Change
    @Serializable @SerialName("refetch") data class Refetch(val ids: List<String>) : Change
    @Serializable @SerialName("addHighlight") data class AddHighlight(val highlight: Highlight) : Change
    @Serializable @SerialName("noteHighlight") data class NoteHighlight(val id: String, val item: String, val note: String) : Change
    @Serializable @SerialName("removeHighlight") data class RemoveHighlight(val id: String, val item: String) : Change
    @Serializable @SerialName("makeFolder") data class MakeFolder(val id: String, val name: String, val parent: String? = null, val query: String? = null) : Change
    @Serializable @SerialName("renameFolder") data class RenameFolder(val id: String, val name: String) : Change
    @Serializable @SerialName("moveFolder") data class MoveFolder(val id: String, val parent: String? = null) : Change
    @Serializable @SerialName("deleteFolder") data class DeleteFolder(val id: String) : Change
    @Serializable @SerialName("renameTag") data class RenameTag(val name: String, val to: String) : Change
    @Serializable @SerialName("deleteTag") data class DeleteTag(val name: String) : Change
    /** Takes back an earlier entry of the outbox. */
    @Serializable @SerialName("undo") data class Undo(val entry: String) : Change
}

/** The id a new thing has on this device until the server gives it its own. */
val Change.newId: String? get() = when (this) {
    is Change.Save -> id
    is Change.MakeFolder -> id
    is Change.AddHighlight -> highlight.id
    else -> null
}

/** The item a save shows as before the server has it. */
val Change.placeholder: Item? get() {
    val item = when (this) {
        is Change.SaveLink -> Item.new(id, ItemType.Link, if ("://" in url) url else "https://$url", title.orEmpty(), note.orEmpty())
        is Change.SaveNote -> Item.new(id, ItemType.Note, title = note.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty().replace(Regex("^#+\\s*"), "").take(120), note = note)
        is Change.SaveFile -> Item.new(id, if (mime == "application/pdf") ItemType.Pdf else ItemType.Image, title = name.substringBeforeLast("."), note = note.orEmpty())
        else -> return null
    }
    return item.copy(tags = (this as Change.Save).tags.map { ItemTag(it) }, folderId = folder)
}

/** Shows the change on an item before the server has made it. */
fun Change.on(item: Item): Item = when (this) {
    is Change.Update -> if (item.id in ids) patch.on(item) else item
    is Change.Trash -> if (item.id in ids) item.copy(state = ItemState.Trashed) else item
    is Change.Restore -> if (item.id in ids) item.copy(state = ItemState.Active) else item
    is Change.Refetch -> if (item.id in ids) item.copy(fetchStatus = "pending") else item
    is Change.RenameTag -> if (item.tags.none { it.name == name }) item else item.copy(tags = item.tags.filterNot { it.name == to }.map { if (it.name == name) it.copy(name = to) else it })
    is Change.DeleteTag -> if (item.tags.none { it.name == name }) item else item.copy(tags = item.tags.filterNot { it.name == name })
    is Change.DeleteFolder -> if (item.folderId == id) item.copy(folderId = null) else item
    else -> item
}

fun Change.on(detail: ItemDetail): ItemDetail {
    val changed = detail.copy(item = on(detail.item))
    return when (this) {
        is Change.AddHighlight -> if (highlight.itemId != detail.item.id || detail.highlights.any { it.id == highlight.id }) changed else changed.copy(highlights = detail.highlights + highlight)
        is Change.NoteHighlight -> changed.copy(highlights = detail.highlights.map { if (it.id == id) it.copy(note = note) else it })
        is Change.RemoveHighlight -> changed.copy(highlights = detail.highlights.filterNot { it.id == id })
        else -> changed
    }
}

fun Change.on(folders: List<Folder>): List<Folder> = when (this) {
    is Change.MakeFolder -> if (folders.any { it.id == id }) folders else folders + Folder(id, name, parent, query)
    is Change.RenameFolder -> folders.map { if (it.id == id) it.copy(name = name) else it }
    is Change.MoveFolder -> folders.map { if (it.id == id) it.copy(parentId = parent) else it }
    is Change.DeleteFolder -> {
        val parent = folders.firstOrNull { it.id == id }?.parentId
        folders.filterNot { it.id == id }.map { if (it.parentId == id) it.copy(parentId = parent) else it }
    }
    else -> folders
}

/** The same change once the server has given something its own id. */
fun Change.replacing(old: String, new: String): Change {
    fun swap(id: String) = if (id == old) new else id
    fun some(id: String?) = id?.let(::swap)
    fun swap(ids: List<String>) = ids.map(::swap)
    return when (this) {
        is Change.SaveLink -> copy(folder = some(folder))
        is Change.SaveNote -> copy(folder = some(folder))
        is Change.SaveFile -> copy(folder = some(folder))
        is Change.Update -> copy(ids = swap(ids), patch = patch.copy(folder = some(patch.folder)))
        is Change.Trash -> copy(ids = swap(ids))
        is Change.Restore -> copy(ids = swap(ids))
        is Change.DeleteForever -> copy(ids = swap(ids))
        is Change.Refetch -> copy(ids = swap(ids))
        is Change.AddHighlight -> copy(highlight = highlight.copy(itemId = swap(highlight.itemId)))
        is Change.NoteHighlight -> copy(id = swap(id), item = swap(item))
        is Change.RemoveHighlight -> copy(id = swap(id), item = swap(item))
        is Change.MakeFolder -> copy(parent = some(parent))
        is Change.RenameFolder -> copy(id = swap(id))
        is Change.MoveFolder -> copy(id = swap(id), parent = some(parent))
        is Change.DeleteFolder -> copy(id = swap(id))
        Change.EmptyTrash, is Change.RenameTag, is Change.DeleteTag, is Change.Undo -> this
    }
}

fun Change.mentions(id: String) = newId != id && replacing(id, "\u0000") != this

/** What came of a change that was sent. */
data class Outcome(
    /** The entry in the activity log, which undoing it needs. A change that did nothing has none. */
    val activity: String? = null,
    /** The id the server gave what was made here. */
    val serverId: String? = null,
    val item: Item? = null
)

fun interface Sender {
    /** `undoing` is the activity entry an `Undo` takes back. */
    suspend fun send(change: Change, files: File, undoing: String?): Outcome
}

/** Sends changes to an Aruvi, having asked once whether it takes ids made here. */
class ServerSender(private val client: Client) : Sender {
    private var withIds: Boolean? = null

    override suspend fun send(change: Change, files: File, undoing: String?): Outcome {
        if (withIds == null && change is Change.Save) withIds = client.takesIds()
        return perform(change, files, undoing, withIds == true)
    }

    private fun outcome(answer: String): Outcome {
        val all = runCatching { json.parseToJsonElement(answer) as? JsonObject }.getOrNull() ?: return Outcome()
        fun word(at: JsonElement?, key: String) = ((at as? JsonObject)?.get(key) as? JsonPrimitive)?.contentOrNull
        val item = all["item"]?.let { runCatching { json.decodeFromJsonElement(Item.serializer(), it) }.getOrNull() }
        return Outcome(word(all["change"], "activityId") ?: word(all, "activityId"), item?.id ?: word(all["folder"], "id") ?: word(all["highlight"], "id"), item)
    }

    private suspend fun perform(change: Change, files: File, undoing: String?, withIds: Boolean): Outcome {
        suspend fun call(method: String, path: String, vararg fields: Pair<String, JsonElement?>) =
            outcome(client.send(method, "/api/v1/$path", body = if (method == "DELETE") null else JsonObject(fields.mapNotNull { (key, value) -> value?.let { key to it } }.toMap())))
        fun some(text: String?) = text?.let(::JsonPrimitive)
        return when (change) {
            is Change.SaveLink -> call("POST", "items/links", "id" to some(change.id.takeIf { withIds }), "url" to some(change.url), "title" to some(change.title),
                "note" to some(change.note), "tags" to change.tags.ifEmpty { null }?.let(::words), "folderId" to some(change.folder))
            is Change.SaveNote -> call("POST", "items/notes", "id" to some(change.id.takeIf { withIds }), "note" to some(change.note),
                "tags" to change.tags.ifEmpty { null }?.let(::words), "folderId" to some(change.folder))
            is Change.SaveFile -> outcome(client.upload(File(files, change.file), change.name, change.mime, listOfNotNull(
                "id" to change.id.takeIf { withIds }, "note" to change.note?.ifEmpty { null }, "tags" to change.tags.ifEmpty { null }?.joinToString(","), "folderId" to change.folder
            ).mapNotNull { (key, value) -> value?.let { key to it } }))
            is Change.Update ->
                // Only one item at a time has a title and a note.
                if (change.ids.size == 1) call("PATCH", "items/${change.ids[0]}", *change.patch.body.toList().toTypedArray())
                else call("POST", "items/bulk", *change.patch.body.toList().toTypedArray(), "ids" to words(change.ids))
            is Change.Trash -> call("POST", "items/trash", "ids" to words(change.ids))
            is Change.Restore -> call("POST", "items/restore", "ids" to words(change.ids))
            is Change.DeleteForever -> call("POST", "items/delete-forever", "ids" to words(change.ids))
            Change.EmptyTrash -> outcome(client.send("POST", "/api/v1/items/empty-trash"))
            is Change.Refetch -> call("POST", "items/refetch", "ids" to words(change.ids))
            is Change.AddHighlight -> change.highlight.let {
                call("POST", "highlights", "itemId" to some(it.itemId), "quote" to some(it.quote), "prefix" to some(it.prefix), "note" to some(it.note.ifEmpty { null }))
            }
            is Change.NoteHighlight -> call("PATCH", "highlights/${change.id}", "note" to some(change.note))
            is Change.RemoveHighlight -> call("DELETE", "highlights/${change.id}")
            is Change.MakeFolder -> call("POST", "folders", "name" to some(change.name), "parentId" to some(change.parent), "query" to some(change.query))
            is Change.RenameFolder -> call("PATCH", "folders/${change.id}", "name" to some(change.name))
            is Change.MoveFolder -> call("PATCH", "folders/${change.id}", "parentId" to change.parent.orNull())
            is Change.DeleteFolder -> call("DELETE", "folders/${change.id}")
            is Change.RenameTag -> call("POST", "tags/merge", "tags" to words(listOf(change.name)), "into" to some(change.to))
            is Change.DeleteTag -> call("POST", "tags/delete", "names" to words(listOf(change.name)))
            is Change.Undo -> if (undoing == null) Outcome() else outcome(client.send("POST", "/api/v1/activity/$undoing/undo"))
        }
    }
}
