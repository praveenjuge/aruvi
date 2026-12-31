package com.praveenjuge.aruvi

import android.app.PendingIntent
import android.content.ClipboardManager
import android.content.Intent
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.praveenjuge.aruvi.kit.Address
import com.praveenjuge.aruvi.kit.Change
import com.praveenjuge.aruvi.kit.newId
import kotlinx.coroutines.delay

/** A tile in Quick Settings that saves the link someone copied. */
class PasteTile : TileService() {
    override fun onStartListening() { qsTile?.apply { state = Tile.STATE_INACTIVE; updateTile() } }

    override fun onClick() = unlockAndRun {
        val paste = Intent(this, PasteActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivityAndCollapse(PendingIntent.getActivity(this, 0, paste, PendingIntent.FLAG_IMMUTABLE))
    }
}

/** The share sheet, for what was copied. Only a link: anything else copied may well be a secret. */
class PasteActivity : ShareActivity() {
    override suspend fun saves(store: Store): Pair<List<Change.Save>, Words?> {
        val clipboard = getSystemService(ClipboardManager::class.java)
        // Android shows it only to the app in front, which this is in a moment.
        repeat(30) { if (!clipboard.hasPrimaryClip()) delay(100) }
        val link = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.let { it.uri?.toString() ?: it.text?.toString() }?.let(Address::link)
        return if (link == null) emptyList<Change.Save>() to Words(R.string.copy_a_link_first) else listOf(Change.SaveLink(newId(), link)) to null
    }
}
