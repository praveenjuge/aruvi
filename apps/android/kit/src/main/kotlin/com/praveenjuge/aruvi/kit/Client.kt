package com.praveenjuge.aruvi.kit

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

sealed class ApiError : Exception() {
    /** No answer: no connection, or the Aruvi can't be reached. */
    data object Offline : ApiError() { private fun readResolve(): Any = Offline }
    /** The sign-in ended. */
    data object SignedOut : ApiError() { private fun readResolve(): Any = SignedOut }
    /** It might work in a while. */
    data object Busy : ApiError() { private fun readResolve(): Any = Busy }
    data object NotAruvi : ApiError() { private fun readResolve(): Any = NotAruvi }
    /** The server said no, and will again. The code is Better Auth's, when it has one. */
    data class Refused(val status: Int, val words: String, val code: String?) : ApiError()
}

/** Who is signed in, and where. The password is never part of it. The cookie is kept as `name=value`. */
@Serializable data class Account(val origin: String, val email: String, val cookie: String)

/** Talks to one Aruvi. It keeps no cookies and no cache of its own, and never carries the sign-in to another address. */
class Client(val origin: String, private val cookie: String? = null) {
    constructor(account: Account) : this(account.origin, account.cookie)

    companion object {
        /** The server knows the app by this: it names the device in Settings and keeps the sign-in for a year. */
        var userAgent = "Aruvi/0 (Android; Android 0)"

        // A redirect takes the headers along, the sign-in among them, so none is followed.
        private val http = OkHttpClient.Builder().followRedirects(false).readTimeout(30, TimeUnit.SECONDS).writeTimeout(5, TimeUnit.MINUTES).build()
        private val web = http.newBuilder().followRedirects(true).build()

        fun takesIds(spec: JsonElement): Boolean {
            fun JsonElement?.at(vararg keys: String) = keys.fold(this) { at, key -> (at as? JsonObject)?.get(key) }
            val schema = spec.at("paths", "/api/v1/items/notes", "post", "requestBody", "content", "application/json", "schema") ?: return false
            val name = (schema.at("\$ref") as? JsonPrimitive)?.contentOrNull?.substringAfterLast("/")
            return ((name?.let { spec.at("components", "schemas", it) }) ?: schema).at("properties", "id") != null
        }
    }

    private fun request(path: String, query: Map<String, String?> = emptyMap()): Request.Builder {
        val url = origin.toHttpUrl().newBuilder().encodedPath(path)
        for ((name, value) in query) if (value != null) url.addQueryParameter(name, value)
        val request = Request.Builder().url(url.build()).header("User-Agent", userAgent)
            // Without it every change is refused: the server lets a cookie change things only from its own pages.
            .header("Origin", origin)
        if (cookie != null) request.header("Cookie", cookie)
        return request
    }

    private suspend fun <T> run(request: Request, with: OkHttpClient = http, read: (Response) -> T): T {
        val call = with.newCall(request)
        val answer = suspendCancellableCoroutine { waiting ->
            waiting.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) = waiting.resume(Result.failure(ApiError.Offline))
                override fun onResponse(call: Call, response: Response) = waiting.resume(runCatching { response.use { check(it); read(it) } })
            })
        }
        return answer.getOrElse { throw if (it is IOException) ApiError.Offline else it }
    }

    private fun check(response: Response) {
        val status = response.code
        when {
            response.isSuccessful -> return
            status == 401 && cookie != null -> throw ApiError.SignedOut
            status in setOf(408, 425, 429) || status >= 500 -> throw ApiError.Busy
            status in 300..399 -> throw ApiError.NotAruvi
        }
        val answer = runCatching { json.parseToJsonElement(response.body.string()) as? JsonObject }.getOrNull()
        fun word(key: String) = (answer?.get(key) as? JsonPrimitive)?.contentOrNull
        throw ApiError.Refused(status, word("message").orEmpty(), word("code"))
    }

    suspend fun send(method: String, path: String, query: Map<String, String?> = emptyMap(), body: JsonObject? = null): String {
        val content = body?.toString()?.toRequestBody("application/json".toMediaType()) ?: if (method == "POST" || method == "PATCH") RequestBody.EMPTY else null
        return run(request(path, query).method(method, content).build()) { it.body.string() }
    }

    private suspend inline fun <reified T> get(path: String, vararg query: Pair<String, String?>): T {
        val answer = send("GET", path, mapOf(*query))
        return runCatching { json.decodeFromString<T>(answer) }.getOrElse { throw ApiError.NotAruvi }
    }

    // Signing in

    /** Checks that an Aruvi answers here, before anyone types a password. */
    suspend fun hello(): SessionInfo = try {
        get("/api/v1/session")
    } catch (error: ApiError) {
        throw if (error is ApiError.Refused || error == ApiError.SignedOut) ApiError.NotAruvi else error
    }

    suspend fun signIn(email: String, password: String): Account {
        val body = JsonObject(mapOf("email" to JsonPrimitive(email), "password" to JsonPrimitive(password))).toString()
        val cookies = run(request("/api/auth/sign-in/email").post(body.toRequestBody("application/json".toMediaType())).build()) { it.headers("Set-Cookie") }
        val session = cookies.map { it.substringBefore(";").trim() }.firstOrNull { it.substringBefore("=").endsWith("aruvi.session_token") && it.substringAfter("=").isNotEmpty() }
        return Account(origin, email, session ?: throw ApiError.NotAruvi)
    }

    private fun words(vararg fields: Pair<String, String>) = JsonObject(fields.associate { it.first to JsonPrimitive(it.second) })
    suspend fun requestPasswordReset(email: String) { send("POST", "/api/auth/request-password-reset", body = words("email" to email)) }
    suspend fun register(email: String) { send("POST", "/api/auth/register", body = words("email" to email)) }
    suspend fun signOut() { send("POST", "/api/auth/sign-out", body = words()) }
    suspend fun deleteAccount(password: String) { send("POST", "/api/auth/delete-user", body = words("password" to password)) }

    // Reading

    suspend fun items(q: String = "", folder: String? = null, sort: ItemSort? = null, offset: Int = 0, limit: Int = 60): ItemPage =
        get("/api/v1/items", "q" to q.ifEmpty { null }, "folder" to folder, "sort" to sort?.word, "offset" to offset.takeIf { it > 0 }?.toString(), "limit" to "$limit")
    suspend fun item(id: String): ItemDetail = get("/api/v1/items/$id")
    suspend fun related(id: String): List<Item> = get("/api/v1/items/$id/related", "limit" to "6")
    suspend fun highlights(offset: Int = 0): HighlightPage = get("/api/v1/highlights", "offset" to "$offset", "limit" to "50")
    suspend fun shuffle(): ShuffledItem = get("/api/v1/items/shuffle")
    suspend fun keep(id: String) { send("POST", "/api/v1/items/keep", body = JsonObject(mapOf("ids" to JsonArray(listOf(JsonPrimitive(id)))))) }
    suspend fun folders(): List<Folder> = get("/api/v1/folders")
    suspend fun tags(): List<TagSummary> = get("/api/v1/tags")

    // The account

    suspend fun devices(): List<Device> = get("/api/v1/account/sessions")
    suspend fun signOut(device: Device) { send("DELETE", "/api/v1/account/sessions/${device.id}") }
    suspend fun storage(): StorageUsage = get("/api/v1/me/storage")
    suspend fun keepsSnapshots(): Boolean = (get<JsonObject>("/api/v1/me/settings")["snapshots"] as? JsonPrimitive)?.booleanOrNull ?: throw ApiError.NotAruvi
    suspend fun keepSnapshots(on: Boolean) { send("PATCH", "/api/v1/me/settings", body = JsonObject(mapOf("snapshots" to JsonPrimitive(on)))) }
    suspend fun activity(by: ActivityEntry.Actor? = null, offset: Int = 0): ActivityPage =
        get("/api/v1/activity", "by" to by?.word, "offset" to offset.takeIf { it > 0 }?.toString(), "limit" to "50")
    suspend fun takeBack(change: ActivityEntry, again: Boolean) { send("POST", "/api/v1/activity/${change.id}/${if (again) "redo" else "undo"}") }

    /** Whether new saves can carry an id made here, so that sending one again can't save it twice. */
    suspend fun takesIds(): Boolean = takesIds(get<JsonElement>("/api/v1/openapi.json"))

    /** A picture or file, written to `to`. The sign-in goes along only to this Aruvi's own files; any other site sees nothing about who asks. */
    suspend fun download(address: String, to: File, limit: Long = 60L shl 20) {
        val isOwn = address.startsWith("/") && !address.startsWith("//")
        if (!isOwn && Address.web(address)?.startsWith("https", ignoreCase = true) != true) throw ApiError.Refused(0, "", null)
        val request = if (isOwn) request(address.substringBefore("?")).build() else
            runCatching { Request.Builder().url(address).header("User-Agent", "Mozilla/5.0").build() }.getOrElse { throw ApiError.Refused(0, "", null) }
        run(request, if (isOwn) http else web) { response ->
            val part = File(to.path + ".part")
            try {
                var size = 0L
                part.outputStream().use { out ->
                    val buffer = ByteArray(1 shl 16)
                    val source = response.body.byteStream()
                    while (true) {
                        val count = source.read(buffer)
                        if (count < 0) break
                        size += count
                        if (size > limit) throw ApiError.Refused(0, "", null)
                        out.write(buffer, 0, count)
                    }
                }
                part.renameTo(to)
            } finally {
                part.delete()
            }
        }
    }

    // Changing

    suspend fun upload(file: File, name: String, mime: String, fields: List<Pair<String, String>>): String {
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
        for ((key, value) in fields) form.addFormDataPart(key, value)
        form.addFormDataPart("file", name.replace(Regex("[\"\\\\\r\n]"), "_"), file.asRequestBody(mime.toMediaType()))
        if (!file.exists()) throw ApiError.Refused(0, "", "FILE_GONE")
        return run(request("/api/v1/items/files").post(form.build()).build()) { it.body.string() }
    }

    /** Changes to the library as they happen. */
    internal fun events() = request("/api/v1/events").build()
    internal val sockets get() = http
}

internal fun String?.orNull(): JsonElement = this?.let(::JsonPrimitive) ?: JsonNull
