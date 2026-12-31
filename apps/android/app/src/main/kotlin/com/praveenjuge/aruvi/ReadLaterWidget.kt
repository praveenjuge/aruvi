package com.praveenjuge.aruvi

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.glance.*
import androidx.glance.action.clickable
import androidx.glance.appwidget.*
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.color.ColorProvider
import androidx.glance.layout.*
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import com.praveenjuge.aruvi.kit.Item
import com.praveenjuge.aruvi.kit.ItemQuery
import com.praveenjuge.aruvi.kit.ItemState
import com.praveenjuge.aruvi.kit.Place
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class ReadLaterReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget = ReadLaterWidget() }

/** The newest of Read later, to open from the home screen. */
class ReadLaterWidget : GlanceAppWidget() {
    data class Reading(val items: List<Pair<Item, Bitmap?>> = emptyList(), val total: Int = 0, val isSignedIn: Boolean = true)

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        load(context)
        provideContent { val now by reading.collectAsState(); Later(now) }
    }

    /** What the list of widgets shows: how it's laid out, and nothing of anyone's library. */
    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent { Later(null) }

    companion object {
        private const val SHOWN = 12
        private val reading = MutableStateFlow(Reading())

        /** Shows what changed, when there is a widget at all. */
        suspend fun refresh(context: Context) {
            if (GlanceAppWidgetManager(context).getGlanceIds(ReadLaterWidget::class.java).isEmpty()) return
            load(context)
            ReadLaterWidget().updateAll(context)
        }

        /** What the server has, or else what the app kept. */
        private suspend fun load(context: Context) = withContext(Dispatchers.Main) {
            val store = (context.applicationContext as AruviApp).session.store ?: return@withContext run { reading.value = Reading(isSignedIn = false) }
            fun Item.isLater() = state == ItemState.Active && readLaterAt != null
            val page = withTimeoutOrNull(10_000) { store.ask { store.client.items(ItemQuery(Place.Fixed.Later).q, limit = SHOWN) }.getOrNull() }
            if (page != null) store.know(page.items)
            val kept = store.items.values.filter { it.isLater() }.sortedByDescending { it.savedAt }
            val items = page?.items?.mapNotNull { store.items[it.id] }?.filter { it.isLater() } ?: kept.take(SHOWN)
            reading.value = Reading(items.map { item -> item to item.picture?.let { store.picture(it, 160) } }, page?.total ?: kept.size)
        }

        /** Android asks for a picture of the widget once for each version and language. */
        suspend fun preview(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return
            val settings = context.getSharedPreferences("look", Context.MODE_PRIVATE)
            val now = "${BuildConfig.VERSION_CODE} ${context.resources.configuration.locales[0]}"
            if (settings.getString("preview", null) == now) return
            if (GlanceAppWidgetManager(context).setWidgetPreviews(ReadLaterReceiver::class) == GlanceAppWidgetManager.SET_WIDGET_PREVIEWS_RESULT_SUCCESS) settings.edit { putString("preview", now) }
        }
    }
}

private val card = ColorProvider(Color.White, Color(0xFF1A1D1A))
private val ink = ColorProvider(Color(0xFF191C19), Color(0xFFE2E5E2))
private val quiet = ColorProvider(Color(0xFF5A615B), Color(0xFFBEC5BF))
private val green = ColorProvider(Color(0xFF2B7A3B), Color(0xFF5FBF72))
private val fill = ColorProvider(Color(0xFFF2F3F2), Color(0xFF2E322E))

@Composable private fun words(@StringRes id: Int) = LocalContext.current.getString(id)
@Composable private fun open(address: String) = actionStartActivity(
    Intent(Intent.ACTION_VIEW, address.toUri(), LocalContext.current, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))

@Composable private fun Later(now: ReadLaterWidget.Reading?) = Column(
    GlanceModifier.fillMaxSize().appWidgetBackground().background(card).cornerRadius(android.R.dimen.system_app_widget_background_radius).padding(top = 4.dp, start = 4.dp, end = 4.dp)
) {
    val later = open("aruvi://later")
    Row(GlanceModifier.fillMaxWidth().height(48.dp).padding(horizontal = 12.dp).clickable(later), verticalAlignment = Alignment.CenterVertically) {
        Image(ImageProvider(Drawings.later), null, GlanceModifier.size(20.dp), colorFilter = ColorFilter.tint(green))
        Text(words(R.string.read_later), GlanceModifier.defaultWeight().padding(start = 8.dp), TextStyle(green, 14.sp, FontWeight.Bold), maxLines = 1)
        if (now != null && now.total > 0) Text("${now.total}", style = TextStyle(quiet, 14.sp))
    }
    if (now == null) Column { repeat(3) { Line(null, null, null) } }
    else if (now.items.isEmpty()) Box(GlanceModifier.fillMaxSize().padding(bottom = 24.dp).clickable(later), Alignment.Center) {
        Text(words(if (now.isSignedIn) R.string.nothing_to_read else R.string.sign_in_first), style = TextStyle(quiet, 14.sp))
    } else LazyColumn(GlanceModifier.fillMaxSize()) {
        items(now.items, { it.first.id.hashCode().toLong() }) { (item, picture) -> Line(item, picture, open("aruvi://item/${item.id}")) }
    }
}

@Composable private fun Line(item: Item?, picture: Bitmap?, action: androidx.glance.action.Action?) = Row(
    GlanceModifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).let { if (action == null) it else it.clickable(action) }, verticalAlignment = Alignment.CenterVertically
) {
    Box(GlanceModifier.size(40.dp).background(fill).cornerRadius(10.dp), Alignment.Center) {
        if (picture != null) Image(ImageProvider(picture), null, GlanceModifier.fillMaxSize().cornerRadius(10.dp), ContentScale.Crop)
        else if (item != null) Image(ImageProvider(Drawings.of(item.type)), null, GlanceModifier.size(20.dp), colorFilter = ColorFilter.tint(quiet))
    }
    Spacer(GlanceModifier.width(12.dp))
    if (item == null) Box(GlanceModifier.defaultWeight().height(12.dp).background(fill).cornerRadius(6.dp)) {}
    else Text(item.displayTitle ?: words(R.string.untitled), GlanceModifier.defaultWeight(), TextStyle(ink, 14.sp, FontWeight.Medium), maxLines = 2)
}
