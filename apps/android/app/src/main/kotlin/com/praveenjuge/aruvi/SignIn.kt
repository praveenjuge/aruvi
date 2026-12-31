package com.praveenjuge.aruvi

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.praveenjuge.aruvi.kit.Account
import com.praveenjuge.aruvi.kit.Address
import com.praveenjuge.aruvi.kit.ApiError
import com.praveenjuge.aruvi.kit.Client
import com.praveenjuge.aruvi.kit.SessionInfo
import kotlinx.coroutines.launch

private enum class Step { Address, Password, Forgot, Register }

/** Signing in: where the Aruvi is, then who. When a sign-in ended, only the same person can go on, in `again`. */
@Composable fun SignIn(session: Session, again: Account? = null, onDone: () -> Unit = {}) {
    var step by rememberSaveable { mutableStateOf(Step.Address) }
    var address by rememberSaveable { mutableStateOf(again?.origin ?: session.lastAddress) }
    var email by rememberSaveable { mutableStateOf(again?.email ?: session.lastEmail) }
    var origin by rememberSaveable { mutableStateOf("") }
    var info by remember { mutableStateOf<SessionInfo?>(null) }
    val found = info
    BackHandler(step != Step.Address) { step = if (step == Step.Password) Step.Address else Step.Password }
    when {
        // What was found isn't kept while the app is away, so it's asked for again.
        step == Step.Address || found == null -> AddressStep(address, { address = it }) { where, what -> origin = where; info = what; step = Step.Password }
        step == Step.Password -> PasswordStep(session, origin, found, email, { email = it }, { step = Step.Address }, { step = it }, onDone)
        else -> EmailLinkStep(step == Step.Register, origin, found, email, { email = it }) { step = Step.Password }
    }
}

@Composable private fun AddressStep(address: String, type: (String) -> Unit, onFound: (String, SessionInfo) -> Unit) {
    val form = rememberForm()
    val wrong = stringResource(R.string.that_doesnt_look_like_a_web_address)
    val browser = LocalUriHandler.current
    fun check() {
        val origin = Address.origin(address, allowsLocal = BuildConfig.ALLOWS_LOCAL)
        if (origin == null) form.problem = wrong else form.run { onFound(origin, Client(origin).hello()) }
    }
    SignInPage(actions = {
        MainButton(R.string.go_on, form, address.isNotBlank(), ::check)
        TextButton({ browser.openUri("https://aruvi.praveenjuge.com") }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.get_your_own_aruvi), textAlign = TextAlign.Center) }
        TextButton({ browser.openUri("https://aruvi.praveenjuge.com/privacy#apps") }, Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("privacy")) { Text(stringResource(R.string.privacy), color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }) {
        Column(Modifier.fillMaxWidth().padding(top = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!isLargeText) Box(Modifier.padding(bottom = 12.dp).size(72.dp).background(Shade.selected, RoundedCornerShape(20.dp)), Alignment.Center) {
                // The launcher's picture has room around it for the shapes phones cut it to.
                Icon(painterResource(R.drawable.icon_foreground), null, Modifier.requiredSize(108.dp), Color.White)
            }
            Text(stringResource(R.string.welcome_to_aruvi), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
            Text(stringResource(R.string.enter_your_aruvis_address_to_sign_in), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        Field(address, { type(it); form.problem = null }, R.string.address, form, tag = "address", example = "aruvi.example.com", keyboard = KeyboardType.Uri, action = ImeAction.Go, onDone = ::check)
        Problem(form)
    }
}

@Composable private fun PasswordStep(
    session: Session, origin: String, found: SessionInfo, email: String, type: (String) -> Unit, back: () -> Unit, go: (Step) -> Unit, onDone: () -> Unit
) {
    val form = rememberForm()
    var password by remember { mutableStateOf("") }
    val (first, second) = remember { FocusRequester.createRefs() }
    fun signIn() {
        if (email.isNotBlank() && password.isNotEmpty()) form.run(onFail = { password = "" }) { session.signIn(origin, email.trim().lowercase(), password); onDone() }
    }
    LaunchedEffect(Unit) { runCatching { (if (email.isEmpty()) first else second).requestFocus() } }
    SignInPage(R.string.sign_in, back, actions = { MainButton(R.string.sign_in, form, email.isNotBlank() && password.isNotEmpty(), ::signIn) }) {
        Text(origin.substringAfter("://"), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Field(email, type, R.string.email, form, Modifier.focusRequester(first), "email", keyboard = KeyboardType.Email, content = ContentType.Username, action = ImeAction.Next, onDone = { second.requestFocus() })
        Field(password, { password = it }, R.string.password, form, Modifier.focusRequester(second), "password", keyboard = KeyboardType.Password, content = ContentType.Password, action = ImeAction.Go, onDone = ::signIn)
        Problem(form)
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            TextButton({ go(Step.Forgot) }, Modifier.testTag("forgot").heightIn(min = 48.dp)) { Text(stringResource(R.string.forgot_password_question)) }
            if (found.canRegister) TextButton({ go(Step.Register) }, Modifier.testTag("create").heightIn(min = 48.dp)) { Text(stringResource(R.string.create_account)) }
        }
    }
}

/** Asks for the email with a link to choose a password. The link opens in the browser, and signing in goes on here. */
@Composable private fun EmailLinkStep(isNew: Boolean, origin: String, found: SessionInfo, email: String, type: (String) -> Unit, back: () -> Unit) {
    val form = rememberForm()
    var isSent by rememberSaveable { mutableStateOf(false) }
    val browser = LocalUriHandler.current
    val wrong = stringResource(R.string.that_doesnt_look_like_an_email_address_sentence)
    fun send() {
        if (!Address.looksLikeEmail(email)) form.problem = wrong else form.run {
            val address = email.trim().lowercase()
            Client(origin).run { if (isNew) register(address) else requestPasswordReset(address) }
            type(address)
            isSent = true
        }
    }
    SignInPage(if (isNew) R.string.create_account else R.string.forgot_password, back, actions = {
        if (found.emailWorks && !isSent) MainButton(R.string.email_me_a_link, form, email.isNotBlank(), ::send)
    }) {
        if (!found.emailWorks) Nothing(Symbols.mail, stringResource(R.string.email_isnt_set_up), text = stringResource(R.string.this_aruvi_cant_send_you_a_link_ask_the)) {
            if (found.isNew) Button({ browser.openUri("$origin/setup") }) { Text(stringResource(R.string.set_up_aruvi)) }
        } else if (isSent) Nothing(Symbols.mail, stringResource(R.string.check_your_email), text = stringResource(R.string.open_the_link_we_sent_to_x_choose_a, email)) {
            Button(back) { Text(stringResource(R.string.sign_in)) }
        } else {
            Text(stringResource(R.string.well_email_you_a_link_to_choose_a_password), color = MaterialTheme.colorScheme.onSurfaceVariant)
            Field(email, type, R.string.email, form, tag = "email", keyboard = KeyboardType.Email, content = ContentType.EmailAddress, action = ImeAction.Send, onDone = ::send)
            Problem(form)
        }
    }
}

/** Something to send, whether it's on its way, and what went wrong. */
class Form(private val launch: (suspend () -> Unit) -> Unit, private val say: (ApiError) -> String) {
    var problem by mutableStateOf<String?>(null)
    var isBusy by mutableStateOf(false)
    fun run(onFail: () -> Unit = {}, work: suspend () -> Unit) {
        if (isBusy) return
        isBusy = true
        problem = null
        launch { try { work() } catch (error: ApiError) { problem = say(error); onFail() } finally { isBusy = false } }
    }
}

@Composable fun rememberForm(): Form {
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    return remember(context) { Form({ scope.launch { it() } }) { it.words.text(context) } }
}

@Composable fun Field(
    text: String, onChange: (String) -> Unit, name: Int, form: Form, modifier: Modifier = Modifier, tag: String, example: String? = null,
    keyboard: KeyboardType, content: ContentType? = null, action: ImeAction, onDone: () -> Unit
) = TextField(
    text, onChange, modifier.fillMaxWidth().testTag(tag).semantics { content?.let { contentType = it } },
    label = { Text(stringResource(name)) }, placeholder = example?.let { { Text(it) } }, singleLine = true, isError = form.problem != null,
    visualTransformation = if (keyboard == KeyboardType.Password) PasswordVisualTransformation() else VisualTransformation.None,
    keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = keyboard, imeAction = action),
    keyboardActions = KeyboardActions { onDone() }, shape = RoundedCornerShape(16.dp),
    colors = TextFieldDefaults.colors(
        focusedContainerColor = Shade.card, unfocusedContainerColor = Shade.card, errorContainerColor = Shade.card,
        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, errorIndicatorColor = Color.Transparent
    )
)

@Composable fun Problem(form: Form) {
    form.problem?.let { Text(it, Modifier.testTag("problem").padding(horizontal = 16.dp).semantics { liveRegion = LiveRegionMode.Polite }, MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
}

@Composable fun MainButton(name: Int, form: Form, enabled: Boolean, onClick: () -> Unit) =
    Button(onClick, Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("go"), enabled) {
        if (form.isBusy) CircularProgressIndicator(Modifier.size(24.dp), LocalContentColor.current, 2.dp) else Text(stringResource(name), style = MaterialTheme.typography.titleMedium)
    }

/** What to fill in, and what to do next at the bottom, near the thumb. With more room it's all one group in the middle. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun SignInPage(title: Int? = null, back: (() -> Unit)? = null, actions: @Composable ColumnScope.() -> Unit, content: @Composable ColumnScope.() -> Unit) =
    Scaffold(topBar = {
        if (title != null) TopAppBar(title = { Text(stringResource(title)) }, navigationIcon = { if (back != null) IconAction(Symbols.back, R.string.close, onClick = back) },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent))
    }, contentWindowInsets = WindowInsets.safeDrawing) { room ->
        BoxWithConstraints(Modifier.fillMaxSize().padding(room).consumeWindowInsets(room)) {
            val isCentred = maxWidth >= 600.dp
            val isTogether = isCentred || isLargeText || maxHeight < 420.dp
            val height = maxHeight
            Column(Modifier.align(Alignment.TopCenter).widthIn(max = if (isCentred) 440.dp else 560.dp).fillMaxHeight()) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).heightIn(min = if (isCentred) height else 0.dp).padding(horizontal = 24.dp, vertical = 8.dp),
                    if (isCentred) Arrangement.spacedBy(16.dp, Alignment.CenterVertically) else Arrangement.spacedBy(16.dp)) {
                    content()
                    if (isTogether) Column(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp), content = actions)
                }
                if (!isTogether) Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp), Arrangement.spacedBy(8.dp), content = actions)
            }
        }
    }
