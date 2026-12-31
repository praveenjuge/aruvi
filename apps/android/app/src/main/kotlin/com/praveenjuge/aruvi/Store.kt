package com.praveenjuge.aruvi

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import androidx.annotation.StringRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.praveenjuge.aruvi.kit.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.InputStream

/** Words to show, in the language of whoever reads them. */
data class Words(@param:StringRes val id: Int, val with: List<Any> = emptyList(), val verbatim: String? = null) {
    fun text(context: Context) = verbatim ?: context.getString(id, *with.toTypedArray())
}

/** Why it didn't work, in the server's words when it has some for people. */
val ApiError.words: Words get() = when (this) {
    ApiError.Offline -> Words(R.string.cant_reach_your_aruvi_check_your_connection_and_try)
    ApiError.SignedOut -> Words(R.string.sign_in_to_continue)
    ApiError.NotAruvi -> Words(R.string.no_aruvi_answers_at_this_address)
    ApiError.Busy -> Words(R.string.your_aruvi_is_busy_try_again_in_a_minute)
    is ApiError.Refused -> when (code) {
        "INVALID_EMAIL_OR_PASSWORD" -> Words(R.string.wrong_email_or_password)
        "INVALID_EMAIL" -> Words(R.string.that_doesnt_look_like_an_email_address)
        "INVALID_PASSWORD" -> Words(R.string.that_isnt_your_current_password)
        "REGISTRATION_CLOSED" -> Words(R.string.nobody_can_create_an_account_here_right_now_ask)
        "EMAIL_NOT_SET_UP" -> Words(R.string.email_isnt_set_up_yet)
        else -> if (words.isEmpty()) Words(R.string.something_went_wrong_please_try_again) else Words(0, verbatim = words)
    }
}

/** The signed-in person's library: what's on this device, what the server says, and what's on its way there. */
class Store(
    val account: Account, private val disk: Disk, private val pictures: Pictures,
    /** Asks Android to send what's waiting, should the app be gone before it could. */
    private val sendLater: () -> Unit,
    /** Told a moment after something changes here, for what shows outside the app. */
    private val changed: () -> Unit
) {
    data class Listing(
        val ids: List<String> = emptyList(), val total: Int = 0, val nextOffset: Int? = null, val isLoading: Boolean = false,
        /** Whether the server has answered since the app opened. */
        val isFresh: Boolean = false, val problem: ApiError? = null
    )
    class Toast(val words: Words, val undo: (() -> Unit)? = null)

    val client = Client(account)
    private val scope: CoroutineScope = MainScope()
    private val outbox = Outbox(disk.outbox)
    private val sender = ServerSender(client)

    var items by mutableStateOf(emptyMap<String, Item>()); private set
    var lists by mutableStateOf(emptyMap<ItemQuery, Listing>()); private set
    var details by mutableStateOf(emptyMap<String, ItemDetail>()); private set
    var folders by mutableStateOf(emptyList<Folder>()); private set
    var tags by mutableStateOf(emptyList<TagSummary>()); private set
    var waiting by mutableStateOf(emptyList<Outbox.Entry>()); private set
    var isOffline by mutableStateOf(false); private set
    /** The sign-in ended on the server. Nothing is wiped, so changes that wait can go out after signing in again. */
    var needsSignIn by mutableStateOf(false); private set
    /** What just happened. The app shows it for a few seconds. */
    var toast by mutableStateOf<Toast?>(null)

    /** How many items some places have, for those nobody has open. */
    var counts by mutableStateOf(emptyMap<Place, Int>()); private set
    /** Goes up each time something may have changed on the server, for pages that ask it themselves. */
    var refreshes by mutableIntStateOf(0); private set
    /** How much room the library takes on the server, and nothing until it has been asked once. */
    var storage by mutableStateOf<Disk.Storage?>(null); private set
    val failures get() = waiting.filter { it.failure != null }

    /** The ids the server gave to things made here, for screens that still have the old one. */
    private var renamed by mutableStateOf(emptyMap<String, String>())
    private var firstIds by mutableStateOf(emptyMap<String, String>())
    private val visible = mutableMapOf<ItemQuery, Int>()
    private var kept = emptyMap<String, List<String>>()
    private var keeping: Job? = null
    private var refreshing: Job? = null
    /** Counts the changes made here, to notice an answer that's older than one of them. */
    private var edits = 0
    private val snapshots = Choice()
    private val undone = Undone()

    init {
        val library = disk.library()
        items = library.items
        folders = library.folders
        tags = library.tags
        kept = library.lists
        waiting = outbox.pending()
        storage = disk.storage()
        scope.launch { followOutbox() }
    }

    /** Lets go of everything, so nothing is written back after the device is wiped. */
    fun stop() = scope.cancel()

    // Running

    /** Follows the server and the connection for as long as the app is in front. */
    suspend fun run(context: Context): Unit = coroutineScope {
        launch { followConnection(context) }
        launch { LiveUpdates(client).listen { events -> withContext(Dispatchers.Main) { if (events == null) sync() else changed(events) } } }
        launch { sync() }
    }

    private suspend fun followOutbox() = outbox.events.collect { event ->
        when (event) {
            is Outbox.Event.Sent -> {
                edits++
                val made = event.entry.change.newId
                val given = event.outcome.serverId
                if (made != null && given != null && made != given) rename(made, given)
                updateWaiting()
                event.outcome.item?.let { merge(listOf(it)) }
                refreshSoon()
            }
            is Outbox.Event.Refused -> {
                updateWaiting()
                toast = Toast(if (event.words.isEmpty()) Words(R.string.something_went_wrong_please_try_again) else Words(0, verbatim = event.words))
                (event.entry.change as? Change.AddHighlight)?.highlight?.let { gone -> detail(gone.itemId) { it.copy(highlights = it.highlights.filterNot { one -> one.id == gone.id }) } }
                refreshSoon()
            }
            Outbox.Event.SignedOut -> needsSignIn = true
        }
    }

    private suspend fun followConnection(context: Context) {
        val network = context.getSystemService(ConnectivityManager::class.java)
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { scope.launch { if (isOffline) sync() } }
            override fun onLost(network: Network) { scope.launch { isOffline = true } }
        }
        network.registerDefaultNetworkCallback(callback)
        try { awaitCancellation() } finally { network.unregisterNetworkCallback(callback) }
    }

    private fun changed(events: List<LibraryEvent>) {
        for (id in events.flatMap { it.ids }) if (id in details) scope.launch { loadDetail(id) }
        refreshSoon()
    }

    /** Many changes often come at once, and one look covers them all. */
    private fun refreshSoon() {
        refreshing?.cancel()
        refreshing = scope.launch { delay(400); refresh() }
    }

    /** Sends what's waiting, then reads everything on screen again. */
    suspend fun sync() {
        send()
        refresh()
        if (!isOffline) keepForOffline()
    }

    suspend fun refresh() = coroutineScope {
        refreshes++
        launch { read { client.folders() }?.let { new -> folders = waiting.fold(new) { now, entry -> entry.change.on(now) } } }
        launch { read { client.tags() }?.let { tags = it } }
        for (query in visible.keys.toList()) launch { load(query) }
    }

    /** Asks the server for something, and notes whether it could be reached. */
    suspend fun <T> ask(work: suspend () -> T): Result<T> = try {
        Result.success(work()).also { isOffline = false }
    } catch (error: ApiError) {
        if (error == ApiError.Offline) isOffline = true
        if (error == ApiError.SignedOut) needsSignIn = true
        Result.failure(error)
    }

    /**
     * Asks for something that changes made here show up in, and again when something changed meanwhile: a list asked for
     * just before something is saved can arrive just after, without the new item.
     */
    private suspend fun <T> answer(work: suspend () -> T): Result<T> {
        repeat(3) {
            val before = edits
            val answer = ask(work)
            if (edits == before) return answer
        }
        return ask(work)
    }
    private suspend fun <T> read(work: suspend () -> T): T? = answer(work).getOrNull()

    suspend fun loadCounts() = coroutineScope {
        for (place in listOf(Place.Fixed.Later, Place.Fixed.Pinned, Place.Fixed.Reminders, Place.Fixed.Archive, Place.Fixed.Trash) + Place.loose) launch {
            ask { client.items(ItemQuery(place).q, limit = 1).total }.onSuccess { counts = counts + (place to it) }
        }
    }

    // Lists

    /** Shows a list for as long as the caller waits. */
    suspend fun show(query: ItemQuery) {
        visible.merge(query, 1, Int::plus)
        if (query !in lists) lists = lists + (query to fromDevice(query))
        try {
            load(query)
            awaitCancellation()
        } finally {
            if (visible.merge(query, -1, Int::plus) == 0) {
                visible -= query
                if (query.text.isNotEmpty()) lists = lists - query
            }
        }
    }

    private fun fromDevice(query: ItemQuery): Listing {
        val ids = kept[query.key]?.filter { it in items }
            ?: items.values.filter { query.finds(it, folders) }.sortedByDescending { it.savedAt }.map { it.id }
        return Listing(ids, ids.size, isLoading = true)
    }

    private fun change(query: ItemQuery, how: (Listing) -> Listing) { lists[query]?.let { lists = lists + (query to how(it)) } }

    private suspend fun load(query: ItemQuery) {
        change(query) { it.copy(isLoading = true) }
        // A list someone has scrolled down stays as long as it was.
        val wanted = (lists[query]?.takeIf { it.isFresh }?.ids?.size ?: 60).coerceIn(60, 200)
        answer { client.items(query.q, query.folder, query.sort, limit = wanted) }.onSuccess { page ->
            merge(page.items, tidying = false)
            val made = waiting.mapNotNull { it.change.placeholder?.id }.filter { id -> items[id]?.let { query.holds(it, folders) } == true }.reversed()
            val ids = undone.into((made + page.items.map { it.id }).distinct(), lists[query]?.ids.orEmpty()).filter { id -> items[id]?.let { query.holds(it, folders) != false } == true }
            lists = lists + (query to Listing(ids, page.total, page.nextOffset, isFresh = true))
            keepSoon(query)
        }.onFailure { error -> change(query) { it.copy(isLoading = false, problem = (error as ApiError).takeIf { _ -> it.ids.isEmpty() }) } }
    }

    suspend fun loadMore(query: ItemQuery) {
        val list = lists[query] ?: return
        val offset = list.nextOffset ?: return
        if (list.isLoading) return
        change(query) { it.copy(isLoading = true) }
        val page = ask { client.items(query.q, query.folder, query.sort, offset) }.getOrNull()
        if (page != null) merge(page.items, tidying = false)
        change(query) { if (page == null) it.copy(isLoading = false) else it.copy(ids = (it.ids + page.items.map(Item::id)).distinct(), nextOffset = page.nextOffset, isLoading = false) }
    }

    /** Takes the server's word for items, with what's still waiting here on top. */
    private fun merge(new: List<Item>, tidying: Boolean = true) {
        val known = new.mapNotNull(undone::over).map { item -> waiting.fold(item) { now, entry -> entry.change.on(now) } }
        items = items + known.associateBy { it.id }
        for (item in known) detail(item.id) { it.copy(item = item) }
        if (tidying) tidyLists()
    }

    private fun detail(id: String, how: (ItemDetail) -> ItemDetail) { details[id]?.let { details = details + (id to how(it)) } }

    /** Moves items between lists as soon as a change is made, without asking the server. */
    private fun tidyLists(adding: List<String> = emptyList()) {
        lists = lists.mapValues { (query, list) ->
            val shown = list.ids.filter { id -> items[id]?.let { query.holds(it, folders) != false } == true }
            val new = adding.filter { id -> id !in shown && items[id]?.let { query.holds(it, folders) } == true }
            if (new.isEmpty() && shown.size == list.ids.size) list else list.copy(ids = new + shown, total = list.total + new.size + shown.size - list.ids.size)
        }
    }

    // One item

    fun current(id: String) = renamed[id] ?: id

    /** The id an item has had since it was made here. A list goes by it, or an open menu would close when the server gives another. */
    fun firstId(id: String) = firstIds[id] ?: id

    /** Reads an item, from the device first. Says why when there's nothing to show. */
    suspend fun open(id: String): ApiError? {
        if (id !in details) withContext(Dispatchers.IO) { disk.detail(id) }?.let { found ->
            details = details + (id to waiting.fold(found) { now, entry -> entry.change.on(now) })
            if (id !in items) items = items + (id to found.item)
        }
        return loadDetail(id)
    }

    private suspend fun loadDetail(id: String): ApiError? = answer { client.item(id) }.onSuccess { found ->
        withContext(Dispatchers.IO) { disk.keep(found) }
        details = details + (id to waiting.fold(found) { now, entry -> entry.change.on(now) })
        merge(listOf(found.item))
    }.exceptionOrNull() as ApiError?

    // Changes

    /** Makes a change here at once and sends it when it can. What comes back takes it back, and so does Undo in what it says. */
    fun make(change: Change, saying: Words? = null): () -> Unit {
        val before = Triple(items, details, lists)
        val old = folders to tags
        apply(change)
        val entry = scope.async(Dispatchers.IO) { outbox.add(change) }
        scope.launch { entry.await(); sendLater(); updateWaiting(); send() }
        val undo = {
            // Only what this change touched goes back. The rest may have changed since.
            fun touches(id: String) = change is Change.RenameTag || change is Change.DeleteTag || change is Change.DeleteFolder || change.mentions(id)
            edits++
            val back = before.first.filter { (id, old) -> touches(id) && items[id] != old }
            val gone = change.placeholder?.let { listOf(it.id, current(it.id)) }.orEmpty()
            val release = undone.hold(back + gone.associateWith { null })
            items = items + back
            details = details + before.second.filterKeys(::touches)
            change.placeholder?.let { items = items - current(it.id) }
            if (change is Change.MakeFolder || change is Change.RenameFolder || change is Change.MoveFolder || change is Change.DeleteFolder) folders = old.first
            if (change is Change.RenameTag || change is Change.DeleteTag) tags = old.second
            lists = lists.mapValues { (query, list) -> before.third[query]?.let { list.copy(ids = it.ids.map(::current)) } ?: list }
            tidyLists()
            scope.launch {
                try {
                    withContext(Dispatchers.IO) { outbox.undo(entry.await().id) }
                    updateWaiting()
                    send()
                } finally {
                    release()
                    edits++
                }
                refresh()
            }
            Unit
        }
        if (saying != null) toast = Toast(saying, undo)
        return undo
    }

    private fun apply(change: Change) {
        edits++
        items = items.mapValues { change.on(it.value) }
        details = details.mapValues { change.on(it.value) }
        folders = change.on(folders)
        var moved = emptyList<String>()
        when (change) {
            is Change.Update -> moved = change.ids
            is Change.Restore -> moved = change.ids
            is Change.Trash -> moved = change.ids
            is Change.DeleteForever -> items = items - change.ids.toSet()
            Change.EmptyTrash -> items = items.filterValues { it.state != ItemState.Trashed }
            is Change.RenameTag -> tags = tags.map { if (it.name == change.name) it.copy(name = change.to) else it }.distinctBy { it.name }
            is Change.DeleteTag -> tags = tags.filterNot { it.name == change.name }
            else -> Unit
        }
        change.placeholder?.let { made ->
            items = items + (made.id to made)
            details = details + (made.id to ItemDetail(made))
            moved = listOf(made.id)
        }
        tidyLists(adding = moved)
        keepSoon()
    }

    /** Says whether nothing is left that could go later. */
    suspend fun send(): Boolean {
        val isDone = withContext(Dispatchers.IO) { outbox.flush(sender) }
        updateWaiting()
        return isDone || needsSignIn
    }
    fun retry(entry: Outbox.Entry) { scope.launch { withContext(Dispatchers.IO) { outbox.retry(entry.id) }; updateWaiting(); send() } }
    fun discard(entry: Outbox.Entry) {
        entry.change.placeholder?.let { items = items - current(it.id); tidyLists() }
        scope.launch { withContext(Dispatchers.IO) { outbox.discard(entry.id) }; updateWaiting(); refresh() }
    }
    private suspend fun updateWaiting() { waiting = withContext(Dispatchers.IO) { outbox.pending() } }

    private fun rename(old: String, new: String) {
        renamed = renamed + (old to new)
        firstIds = firstIds + (new to old)
        fun <T> Map<String, T>.moved(how: (T) -> T) = this[old]?.let { value -> if (new in this) this - old else this - old + (new to how(value)) } ?: this
        items = items.moved { it.copy(id = new) }
        details = details.moved { it.copy(item = it.item.copy(id = new)) }.mapValues { (_, detail) ->
            if (detail.highlights.none { it.id == old }) detail else detail.copy(highlights = detail.highlights.map { if (it.id == old) it.copy(id = new) else it })
        }
        lists = lists.mapValues { (_, list) -> if (old in list.ids) list.copy(ids = list.ids.map { if (it == old) new else it }.distinct()) else list }
        folders = folders.map { if (it.id == old) it.copy(id = new) else it }
    }

    // Offline

    private fun keepSoon(query: ItemQuery? = null) {
        if (query != null && query.place in Place.main && query.isWhole) lists[query]?.let { kept = kept + (query.key to it.ids.take(200)) }
        keeping?.cancel()
        keeping = scope.launch { delay(1000); keepNow() }
    }

    private suspend fun keepNow() {
        val wanted = kept.values.flatten().toSet() + waiting.mapNotNull { it.change.placeholder?.id }
        val (all, lists, folders, tags) = Disk.Library(items, kept, folders, tags)
        withContext(Dispatchers.IO) { disk.keep(Disk.Library(all.filterKeys { it in wanted || disk.hasDetail(it) }, lists, folders, tags)) }
        changed()
    }

    /** Keeps the 60 newest of Read later on the device, with their text. */
    private suspend fun keepForOffline() {
        val later = ItemQuery(Place.Fixed.Later)
        val page = ask { client.items(later.q, limit = 60) }.getOrNull() ?: return
        merge(page.items)
        kept = kept + (later.key to page.items.map { it.id })
        val few = Semaphore(4)
        coroutineScope {
            for (item in page.items) launch(Dispatchers.IO) {
                if (disk.detail(item.id)?.item?.updatedAt == item.updatedAt) return@launch
                few.withPermit {
                    try { disk.keep(client.item(item.id)) } catch (_: ApiError) { return@launch }
                    item.picture?.let { pictures.load(it, client, Pictures.SMALL) }
                }
            }
        }
        withContext(Dispatchers.IO) {
            disk.trimDetails(page.items.mapTo(HashSet()) { it.id })
            disk.trimPictures()
        }
        keepSoon()
    }

    // Storage

    suspend fun loadStorage() {
        val usage = ask { client.storage() }.getOrNull() ?: return
        val answer = snapshots.read { ask { client.keepsSnapshots() } }
        val keeps = (if (answer == null) storage?.keepsSnapshots else answer.getOrNull()) ?: return
        Disk.Storage(usage, keeps).let { storage = it; keep(it) }
    }
    fun keepSnapshots(on: Boolean) {
        val before = storage ?: return
        storage = before.copy(keepsSnapshots = on)
        scope.launch {
            snapshots.send { ask { client.keepSnapshots(on) } }.onSuccess { storage?.let { keep(it) } }.onFailure { storage = storage?.copy(keepsSnapshots = before.keepsSnapshots); say(it) }
        }
    }
    private suspend fun keep(new: Disk.Storage) = withContext(Dispatchers.IO) { disk.keep(new) }
    suspend fun roomHere() = withContext(Dispatchers.IO) { disk.size }

    fun say(error: Throwable) { toast = Toast((error as ApiError).words) }

    // Pictures

    fun readyPicture(address: String, size: Int) = pictures.ready(address, client, size)
    suspend fun picture(address: String, size: Int) = pictures.load(address, client, size)

    suspend fun file(address: String) = pictures.file(address, client)

    /** Puts an item in the list that came from elsewhere, such as an old save to look at. */
    fun know(new: List<Item>) = merge(new)
    fun keepFile(source: InputStream) = outbox.keep(source, FileKind.LIMIT)

    // What people do, in the words each change is named by

    fun toggleLater(item: Item) = (item.readLaterAt == null).let { make(Change.Update(listOf(item.id), Patch(readLater = it)), Words(if (it) R.string.added_to_read_later else R.string.marked_read)) }
    fun togglePin(item: Item) = (item.pinnedAt == null).let { make(Change.Update(listOf(item.id), Patch(pinned = it)), Words(if (it) R.string.pinned else R.string.unpinned)) }
    fun toggleArchive(item: Item) = (item.state != ItemState.Archived).let { make(Change.Update(listOf(item.id), Patch(archived = it)), Words(if (it) R.string.archived else R.string.moved_back_to_the_library)) }
    fun trash(item: Item) = make(Change.Trash(listOf(item.id)), Words(R.string.moved_to_trash))
    fun restore(item: Item) = make(Change.Restore(listOf(item.id)), Words(R.string.restored))
    fun highlight(id: String, quote: String, prefix: String, note: String = "") =
        make(Change.AddHighlight(Highlight(newId(), id, quote, prefix, note, System.currentTimeMillis())), Words(R.string.highlighted))

    fun deleteForever(item: Item) = make(Change.DeleteForever(listOf(item.id)))
    fun move(id: String, folder: String?) {
        if (items[id]?.folderId == folder) return
        make(Change.Update(listOf(id), Patch(folder = folder.orEmpty())), folders.firstOrNull { it.id == folder }?.let { Words(R.string.moved_to_x, listOf(it.name)) } ?: Words(R.string.taken_out_of_its_folder))
    }
    fun setTags(id: String, new: List<String>) {
        val old = items[id]?.tags.orEmpty().map { it.name }
        val added = new - old.toSet()
        val removed = old - new.toSet()
        if (added.isNotEmpty() || removed.isNotEmpty()) make(Change.Update(listOf(id), Patch(addTags = added.ifEmpty { null }, removeTags = removed.ifEmpty { null })))
    }
    fun remind(id: String, at: Long?) = make(Change.Update(listOf(id), Patch(remindAt = at ?: 0)), Words(if (at == null) R.string.reminder_cleared else R.string.reminder_set))
    fun makeFolder(name: String, parent: String? = null) = newId().also { make(Change.MakeFolder(it, name, parent)) }

    /** Saves what someone typed: a link on each line, or else a note. */
    fun save(text: String, folder: String?, tags: List<String>) {
        val lines = text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        if (lines.isEmpty()) return
        if (lines.all(Address::isLink)) for (line in lines) make(Change.SaveLink(newId(), line, tags = tags, folder = folder), Words(R.string.link_saved))
        else make(Change.SaveNote(newId(), text.trim(), tags, folder), Words(R.string.note_saved))
    }
}
