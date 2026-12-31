package com.praveenjuge.aruvi

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import com.praveenjuge.aruvi.kit.Account
import com.praveenjuge.aruvi.kit.ApiError
import com.praveenjuge.aruvi.kit.Client
import com.praveenjuge.aruvi.kit.Disk
import com.praveenjuge.aruvi.kit.json
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Keeps the sign-in in a file only this app on this device can read: its key never leaves Android's Keystore. */
class AccountStore(context: Context) {
    private val file = File(context.noBackupFilesDir, "session")
    private val name = "session"

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(name, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
            generateKey()
        }
    }

    fun load(): Account? = runCatching {
        val kept = file.readBytes()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, kept, 0, 12)) }
        json.decodeFromString<Account>(cipher.doFinal(kept, 12, kept.size - 12).decodeToString())
    }.getOrNull()

    fun save(account: Account) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        file.writeBytes(cipher.iv + cipher.doFinal(json.encodeToString(account).encodeToByteArray()))
    }

    fun clear() { file.delete() }
}

/** Who is signed in, if anyone. */
class Session(private val context: Context) {
    private val scope = MainScope()
    private val accounts = AccountStore(context)
    private val disk = Disk(File(context.filesDir, "library"))
    private val pictures = Pictures(disk)
    private val settings = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    var store by mutableStateOf(accounts.load()?.let(::open))
        private set

    /** The address and email to start signing in with. */
    val lastAddress get() = settings.getString("address", "").orEmpty()
    val lastEmail get() = settings.getString("email", "").orEmpty()

    /** The widget is Android's, and shows what it was last given. */
    fun showOutside() { scope.launch { ReadLaterWidget.refresh(context) } }

    /** Where a link, a shortcut or the widget asked to go, until the app takes it there. */
    var door by mutableStateOf<Uri?>(null)

    private fun open(account: Account) = Store(account, disk, pictures, { SendJob.plan(context) }, ::showOutside)

    suspend fun signIn(origin: String, email: String, password: String) {
        val account = Client(origin).signIn(email, password)
        store?.stop()
        withContext(Dispatchers.IO) {
            // What's on the device belongs to one person at one Aruvi.
            if (origin != lastAddress || email != lastEmail) disk.wipe()
            accounts.save(account)
        }
        settings.edit { putString("address", origin).putString("email", email) }
        store = open(account)
    }

    /** The page that asks for this goes with the library, so it can't be what waits for it. */
    fun signOut() {
        val client = store?.client
        scope.launch {
            wipe()
            try { client?.signOut() } catch (_: ApiError) { /* The device has let go of it either way. */ }
        }
    }

    /** Ends the account on the server, and then all of it here. */
    suspend fun deleteAccount(password: String) {
        val client = store?.client ?: return
        client.deleteAccount(password)
        settings.edit { remove("email") }
        scope.launch { wipe() }
    }

    private suspend fun wipe() {
        store?.stop()
        store = null
        pictures.forget()
        RecentSearches.forget(context)
        withContext(Dispatchers.IO) {
            accounts.clear()
            disk.wipe()
        }
        showOutside()
    }
}
