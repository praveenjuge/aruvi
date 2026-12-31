package com.praveenjuge.aruvi.kit

import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import java.io.File
import java.io.InputStream

/** Writes the whole file or none of it, so being killed halfway never leaves half a file. */
internal fun File.replaceWith(text: String) {
    val part = File("$path.part")
    part.writeText(text)
    if (!part.renameTo(this)) part.delete()
}

/**
 * Changes waiting to be sent, one file each, in the order they were made.
 *
 * All of Android's ways in (the app, the share sheet, the tile, background work) run in one process, so one of these is
 * shared by all. A save that was on its way when the process died goes again, and its id keeps it from being saved twice.
 */
class Outbox(private val folder: File) {
    @Serializable data class Entry(
        val id: String,
        val change: Change,
        /** Why the server wouldn't take it. Such a save stays until the person retries or removes it. */
        val failure: String? = null
    )

    sealed interface Event {
        data class Sent(val entry: Entry, val outcome: Outcome) : Event
        data class Refused(val entry: Entry, val words: String) : Event
        data object SignedOut : Event
    }

    /** What the server called things, kept for a while so a later change or an undo can name them. */
    @Serializable private data class Results(val activities: Map<String, String> = emptyMap(), val ids: Map<String, String> = emptyMap(), val order: List<String> = emptyList())

    private val told = Channel<Event>(Channel.UNLIMITED)
    val events: Flow<Event> = told.receiveAsFlow()

    private val flushing = Mutex()
    /** The entry on its way right now, which can't be forgotten anymore. */
    private var sending: String? = null
    private var lastId = ""

    init { folder.mkdirs() }

    @Synchronized fun add(change: Change): Entry {
        val entry = Entry(nextId(), results().ids.entries.fold(change) { now, (old, new) -> if (now.mentions(old)) now.replacing(old, new) else now })
        write(entry)
        return entry
    }

    /** Copies a file in, so it's still here when it can be sent. Says nothing when it's bigger than `limit`. */
    fun keep(source: InputStream, limit: Long = Long.MAX_VALUE): String? {
        val name = "${newId()}.file"
        val file = File(folder, name)
        var size = 0L
        file.outputStream().use { out ->
            val buffer = ByteArray(1 shl 16)
            while (size <= limit) {
                val count = source.read(buffer)
                if (count < 0) return name
                size += count
                out.write(buffer, 0, count)
            }
        }
        file.delete()
        return null
    }

    @Synchronized fun pending(): List<Entry> =
        folder.list().orEmpty().filter { it.endsWith(".json") }.sorted().mapNotNull { name -> read(name.removeSuffix(".json")) }

    /** Takes a change back: forgets it if it's still here, or asks the server to undo it. */
    @Synchronized fun undo(id: String) {
        if (sending != id && read(id) != null) discard(id) else write(Entry(nextId(), Change.Undo(id)))
    }

    @Synchronized fun discard(id: String) {
        val entry = read(id) ?: return
        remove(entry)
        // What was done to it since means nothing without it.
        val made = entry.change.newId ?: return
        for (waiting in pending()) if (waiting.change.mentions(made)) remove(waiting)
    }

    @Synchronized fun retry(id: String) { read(id)?.let { write(it.copy(failure = null)) } }

    @Synchronized fun serverId(id: String) = results().ids[id] ?: id

    /** Sends what's waiting, oldest first, and stops at the first that has to wait. Says whether nothing is left to send. */
    suspend fun flush(sender: Sender): Boolean = flushing.withLock {
        val skipped = HashSet<String>()
        val blocked = HashSet<String>()
        while (true) {
            val entry = next(skipped, blocked) ?: return true
            try {
                val undoing = (entry.change as? Change.Undo)?.let { synchronized(this) { results().activities[it.entry] } }
                // It did nothing, or was refused, so there's nothing to take back.
                if (entry.change is Change.Undo && undoing == null) {
                    synchronized(this) { remove(entry) }
                    continue
                }
                val outcome = sender.send(entry.change, folder, undoing)
                synchronized(this) { record(entry, outcome); remove(entry) }
                told.trySend(Event.Sent(entry, outcome))
            } catch (error: ApiError) {
                when (error) {
                    is ApiError.Refused -> {
                        synchronized(this) { if (entry.change is Change.Save) write(entry.copy(failure = error.words)) else remove(entry) }
                        told.trySend(Event.Refused(entry, error.words))
                    }
                    ApiError.SignedOut -> {
                        told.trySend(Event.SignedOut)
                        return false
                    }
                    ApiError.Offline, ApiError.Busy, ApiError.NotAruvi -> return false
                }
            } finally {
                synchronized(this) { sending = null }
            }
        }
        @Suppress("UNREACHABLE_CODE") true
    }

    @Synchronized private fun next(skipped: MutableSet<String>, blocked: MutableSet<String>): Entry? {
        for (entry in pending()) {
            if (entry.id in skipped) continue
            if (entry.failure != null || blocked.any { entry.change.mentions(it) }) {
                entry.change.newId?.let(blocked::add)
                skipped += entry.id
                continue
            }
            sending = entry.id
            return entry
        }
        return null
    }

    private val resultsFile get() = File(folder, "results")
    private fun results() = runCatching { json.decodeFromString<Results>(resultsFile.readText()) }.getOrDefault(Results())

    private fun record(entry: Entry, outcome: Outcome) {
        val old = results()
        val made = entry.change.newId
        val given = outcome.serverId?.takeIf { made != null && it != made }
        val order = (old.order + listOfNotNull(entry.id, made.takeIf { given != null })).takeLast(400)
        val kept = order.toSet()
        resultsFile.replaceWith(json.encodeToString(Results(
            (old.activities + listOfNotNull(outcome.activity?.let { entry.id to it })).filterKeys(kept::contains),
            (if (given != null) old.ids + (made!! to given) else old.ids).filterKeys(kept::contains),
            order
        )))
        if (given != null) for (waiting in pending()) if (waiting.change.mentions(made!!)) write(waiting.copy(change = waiting.change.replacing(made, given)))
    }

    /** Two made in the same millisecond still sort in the order they were made. */
    private fun nextId(): String {
        var id = newId()
        while (id <= lastId) id = newId(System.currentTimeMillis() + 1)
        lastId = id
        return id
    }

    private fun read(id: String): Entry? = runCatching { json.decodeFromString<Entry>(File(folder, "$id.json").readText()) }.getOrNull()
    private fun write(entry: Entry) = File(folder, "${entry.id}.json").replaceWith(json.encodeToString(entry))
    private fun remove(entry: Entry) {
        File(folder, "${entry.id}.json").delete()
        (entry.change as? Change.SaveFile)?.let { File(folder, it.file).delete() }
    }
}
