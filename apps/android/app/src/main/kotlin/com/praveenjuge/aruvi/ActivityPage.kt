package com.praveenjuge.aruvi

import android.content.Context
import android.text.format.DateUtils
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.ActivityEntry
import com.praveenjuge.aruvi.kit.ApiError
import com.praveenjuge.aruvi.kit.byDay
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

private val ActivityEntry.Actor.icon get() = when (this) { ActivityEntry.Actor.Person -> Symbols.user; ActivityEntry.Actor.Agent -> Symbols.agent; ActivityEntry.Actor.System -> Symbols.clock }

/** Every change to the library and who made it, newest first, to take back or make again. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun ActivityPage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val scope = rememberCoroutineScope()
    var by by rememberSaveable { mutableStateOf<ActivityEntry.Actor?>(null) }
    var all by remember(by) { mutableStateOf<List<ActivityEntry>?>(null) }
    var next by remember(by) { mutableStateOf<Int?>(null) }
    var problem by remember(by) { mutableStateOf<ApiError?>(null) }
    var isPulled by remember { mutableStateOf(false) }

    /** Reads the newest ones again, and keeps the older ones someone has scrolled to. */
    suspend fun load() {
        val asked = by
        problem = null
        val answer = store.ask { store.client.activity(asked) }
        if (asked != by) return
        answer.onSuccess { page ->
            val fresh = page.entries.mapTo(HashSet()) { it.id }
            val oldest = page.entries.lastOrNull()?.createdAt ?: 0
            val older = all.orEmpty().filter { it.id !in fresh && it.createdAt < oldest }
            all = page.entries + older
            next = page.nextOffset?.plus(older.size)
        }.onFailure { problem = it as ApiError }
    }
    suspend fun loadMore(offset: Int) {
        val asked = by
        val page = store.ask { store.client.activity(asked, offset) }.getOrNull() ?: return
        if (asked != by) return
        all = (all.orEmpty() + page.entries).distinctBy { it.id }
        next = page.nextOffset
    }
    fun change(entry: ActivityEntry, again: Boolean) {
        scope.launch { store.ask { store.client.takeBack(entry, again) }.onSuccess { store.refresh() }.onFailure(store::say) }
    }

    LaunchedEffect(by, store.refreshes) { load() }
    Column(Modifier.fillMaxSize()) {
        PageBar(stringResource(R.string.activity), navigator::back) { ByMenu(by) { by = it } }
        val shown = all
        if (shown == null) Asking(problem) { scope.launch { load() } }
        else if (shown.isEmpty()) Nothing(Symbols.activity, stringResource(R.string.nothing_yet), text = stringResource(R.string.changes_by_you_and_your_agents_show_here))
        else PullToRefreshBox(isPulled, { scope.launch { isPulled = true; load(); isPulled = false } }, Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize().testTag("activity"), contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                items(shown.byDay(), { it.first.toString() }) { (day, entries) ->
                    Box(Modifier.widthIn(max = 640.dp)) { Boxed(day.name()) { for (entry in entries) key(entry.id) { Entry(entry) { change(entry, it) } } } }
                }
                next?.let { offset -> item(offset) { LaunchedEffect(offset) { loadMore(offset) }; CircularProgressIndicator() } }
            }
        }
    }
}

@Composable private fun ByMenu(by: ActivityEntry.Actor?, pick: (ActivityEntry.Actor?) -> Unit) = Box {
    var isOpen by remember { mutableStateOf(false) }
    IconAction(Symbols.sliders, R.string.show_changes_by, Modifier.testTag("activity-by"), if (by == null) LocalContentColor.current else MaterialTheme.colorScheme.primary) { isOpen = true }
    AppMenu(isOpen, { isOpen = false }) {
        @Composable fun row(name: Int, icon: androidx.compose.ui.graphics.vector.ImageVector, who: ActivityEntry.Actor?) = MenuRow(name, icon, by == who) { isOpen = false; pick(who) }
        row(R.string.all, Symbols.activity, null)
        row(R.string.you, Symbols.user, ActivityEntry.Actor.Person)
        row(R.string.agents, Symbols.agent, ActivityEntry.Actor.Agent)
        row(R.string.app_name, Symbols.clock, ActivityEntry.Actor.System)
    }
}

@Composable private fun LocalDate.name(): String {
    val today = LocalDate.now()
    if (this == today) return stringResource(R.string.today)
    if (this == today.minusDays(1)) return stringResource(R.string.yesterday)
    val year = if (year == today.year) DateUtils.FORMAT_NO_YEAR else DateUtils.FORMAT_SHOW_YEAR
    return DateUtils.formatDateTime(LocalContext.current, atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli(), DateUtils.FORMAT_SHOW_DATE or year)
}

@Composable private fun Entry(entry: ActivityEntry, change: (again: Boolean) -> Unit) {
    val navigator = LocalNavigator.current
    val colors = MaterialTheme.colorScheme
    val id = entry.itemId
    Row(
        (if (id == null) Modifier.semantics(mergeDescendants = true) {} else Modifier.clickable { navigator.read(id, fromList = true) })
            .testTag("change").fillMaxWidth().heightIn(min = 56.dp).padding(start = 16.dp, top = 8.dp, end = 4.dp, bottom = 8.dp),
        Arrangement.spacedBy(16.dp), Alignment.CenterVertically
    ) {
        Symbol(entry.actor.icon, tint = if (entry.actor == ActivityEntry.Actor.Agent) colors.primary else colors.onSurfaceVariant)
        Column(Modifier.weight(1f).padding(end = if (entry.again == null) 12.dp else 0.dp)) {
            Text(entry.summary, color = if (entry.undoneAt == null) colors.onSurface else colors.onSurfaceVariant)
            Text(entry.about(LocalContext.current), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        }
        entry.again?.let { again ->
            val says = stringResource(if (again) R.string.redo_x else R.string.undo_x, entry.summary)
            IconButton({ change(again) }, Modifier.testTag(if (again) "redo-change" else "undo-change")) { Symbol(if (again) Symbols.redo else Symbols.undo, says = says, tint = colors.onSurfaceVariant) }
        }
    }
}

private fun ActivityEntry.about(context: Context): String {
    fun time(at: Long) = DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_TIME)
    val who = when (actor) {
        ActivityEntry.Actor.Person -> context.getString(R.string.you)
        ActivityEntry.Actor.Agent -> clientName ?: context.getString(R.string.an_agent)
        ActivityEntry.Actor.System -> clientName ?: context.getString(R.string.app_name)
    }
    return listOfNotNull(who, time(createdAt), undoneAt?.let { context.getString(R.string.undone_x, time(it)) }, reason?.let { "“$it”" }).joinToString(" · ")
}
