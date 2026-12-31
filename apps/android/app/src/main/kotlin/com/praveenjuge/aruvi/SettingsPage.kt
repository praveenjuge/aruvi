package com.praveenjuge.aruvi

import android.text.format.DateUtils
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.ApiError
import com.praveenjuge.aruvi.kit.Device
import com.praveenjuge.aruvi.kit.placeholder
import kotlinx.coroutines.launch

@Composable fun SettingsPage(session: Session) {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    var isLeaving by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { store.loadStorage() }
    BoxesPage(stringResource(R.string.settings)) {
        Boxed {
            BoxRow(store.account.email, Symbols.user, below = store.account.origin.substringAfter("://"), tint = MaterialTheme.colorScheme.primary)
        }
        Looks()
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
        Boxed {
            BoxRow(stringResource(R.string.devices), Symbols.device) { navigator.go(Page.Spot.Devices) }
            BoxRow(stringResource(R.string.storage), Symbols.storage, value = store.storage?.usage?.total?.asSize()) { navigator.go(Page.Spot.Storage) }
        }
        Boxed {
            BoxRow(stringResource(R.string.sign_out), Symbols.logout) { isLeaving = true }
            BoxRow(stringResource(R.string.delete_account), Symbols.trash, tint = MaterialTheme.colorScheme.error) { navigator.go(Page.Spot.DeleteAccount) }
        }
        Text(stringResource(R.string.aruvi_x, BuildConfig.VERSION_NAME), Modifier.align(Alignment.CenterHorizontally), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
    }
    if (isLeaving) {
        val unsent = store.waiting.size
        val lost = if (unsent > 0) pluralStringResource(R.plurals.x_changes_havent_been_sent_yet_and_would_be, unsent, unsent) + " " else ""
        Ask(R.string.sign_out_question, lost + stringResource(R.string.everything_kept_on_this_device_goes_your_library_stays), R.string.sign_out, { isLeaving = false }) { session.signOut() }
    }
}

/** Theme and language. Android starts the page again with each. */
@Composable private fun Looks() = Column {
    val context = LocalContext.current
    var theme by remember { mutableStateOf(Theme.picked(context)) }
    var language by remember(LocalConfiguration.current) { mutableStateOf(Language.picked(context)) }
    val device = stringResource(R.string.same_as_the_device)
    Boxed {
        PickRow(stringResource(R.string.theme), Symbols.theme, stringResource(theme.label), "theme") { close ->
            for (one in Theme.entries) MenuRow(one.label, when (one) { Theme.System -> Symbols.device; Theme.Light -> Symbols.light; Theme.Dark -> Symbols.dark }, one == theme) { close(); theme = one; one.use(context) }
        }
        PickRow(stringResource(R.string.language), Symbols.language, Language.all.toMap()[language] ?: device, "language") { close ->
            MenuRow(device, Symbols.device, language == null) { close(); language = null; Language.use(null, context) }
            for ((code, name) in Language.all) MenuRow(name, Symbols.language, code == language) { close(); language = code; Language.use(code, context) }
        }
    }
    if (language != null && language != "en") BoxNote(stringResource(R.string.machine_translated_so_some_words_may_be_off))
}

/** Everywhere someone is signed in, to end what they don't recognize. */
@Composable fun DevicesPage() {
    val store = LocalStore.current
    val navigator = LocalNavigator.current
    val scope = rememberCoroutineScope()
    var devices by remember { mutableStateOf<List<Device>?>(null) }
    var problem by remember { mutableStateOf<ApiError?>(null) }
    suspend fun load() {
        problem = null
        store.ask { store.client.devices() }.onSuccess { all -> devices = all.sortedWith(compareByDescending<Device> { it.current }.thenByDescending { it.lastActiveAt }) }.onFailure { problem = it as ApiError }
    }
    LaunchedEffect(Unit) { load() }
    BoxesPage(stringResource(R.string.devices), navigator::back) {
        val shown = devices
        if (shown == null) Asking(problem) { scope.launch { load() } } else Column {
            Boxed {
                for (device in shown) key(device.id) {
                    val active = if (device.current) stringResource(R.string.this_device) else stringResource(R.string.active_x, DateUtils.getRelativeTimeSpanString(device.lastActiveAt, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS))
                    BoxRow(device.device, Symbols.device, Modifier.testTag("device"), below = active, end = {
                        if (!device.current) IconAction(Symbols.logout, R.string.sign_out, Modifier.offset(x = 12.dp), MaterialTheme.colorScheme.error) {
                            scope.launch { store.ask { store.client.signOut(device) }.onSuccess { devices = devices?.minus(device) }.onFailure(store::say) }
                        }
                    })
                }
            }
            BoxNote(stringResource(R.string.sign_out_anything_you_dont_recognize))
        }
    }
}

@Composable fun DeleteAccountPage(session: Session) {
    val navigator = LocalNavigator.current
    val form = rememberForm()
    var password by remember { mutableStateOf("") }
    fun delete() { if (password.isNotEmpty()) form.run(onFail = { password = "" }) { session.deleteAccount(password) } }
    BoxesPage(stringResource(R.string.delete_account), navigator::back) {
        Text(stringResource(R.string.your_account_and_library_go_for_good_enter_your), Modifier.padding(horizontal = 16.dp))
        Field(password, { password = it }, R.string.password, form, tag = "password", keyboard = KeyboardType.Password, content = ContentType.Password, action = ImeAction.Done, onDone = { })
        Problem(form)
        Button(::delete, Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("delete-account"), password.isNotEmpty() && !form.isBusy,
            colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.error, MaterialTheme.colorScheme.onError)) { Text(stringResource(R.string.delete_forever), style = MaterialTheme.typography.titleMedium) }
    }
}
