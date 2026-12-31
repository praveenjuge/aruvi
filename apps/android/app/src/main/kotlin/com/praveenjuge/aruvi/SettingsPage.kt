package com.praveenjuge.aruvi

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.placeholder

@Composable fun SettingsPage(session: Session) {
    val store = LocalStore.current
    var isLeaving by remember { mutableStateOf(false) }
    BoxesPage(stringResource(R.string.settings)) {
        Boxed {
            Row(Modifier.padding(16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Symbol(Symbols.user, tint = MaterialTheme.colorScheme.primary)
                Column {
                    Text(store.account.email, style = MaterialTheme.typography.bodyLarge)
                    Text(store.account.origin.substringAfter("://"), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        if (store.failures.isNotEmpty()) Boxed(stringResource(R.string.couldnt_save)) {
            for (entry in store.failures) key(entry.id) {
                Column(Modifier.padding(start = 16.dp, top = 12.dp, end = 8.dp)) {
                    Text(entry.change.placeholder?.shownTitle.orEmpty(), style = MaterialTheme.typography.bodyLarge)
                    Text(entry.failure.orEmpty().ifEmpty { stringResource(R.string.something_went_wrong) }, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
                    Row(Modifier.align(Alignment.End)) {
                        TextButton({ store.discard(entry) }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text(stringResource(R.string.remove)) }
                        TextButton({ store.retry(entry) }) { Text(stringResource(R.string.try_again)) }
                    }
                }
            }
        }
        Boxed { BoxRow(stringResource(R.string.sign_out), Symbols.logout, tint = MaterialTheme.colorScheme.error) { isLeaving = true } }
    }
    if (isLeaving) {
        val unsent = store.waiting.size
        val lost = if (unsent > 0) pluralStringResource(R.plurals.x_changes_havent_been_sent_yet_and_would_be, unsent, unsent) + " " else ""
        Ask(R.string.sign_out_question, lost + stringResource(R.string.everything_kept_on_this_device_goes_your_library_stays), R.string.sign_out, { isLeaving = false }) { session.signOut() }
    }
}
