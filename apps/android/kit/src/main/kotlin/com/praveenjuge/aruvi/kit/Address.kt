package com.praveenjuge.aruvi.kit

import java.net.URI
import java.security.SecureRandom

/** Where an Aruvi is, from what someone typed. */
object Address {
    private val local = setOf("localhost", "127.0.0.1", "[::1]")

    /**
     * `aruvi.example.com` means HTTPS, and so does a typed `http://`, since a password goes there next.
     * Only an Aruvi on this machine may do without, in debug builds.
     */
    fun origin(input: String, allowsLocal: Boolean = false): String? {
        val typed = input.trim()
        if (typed.isEmpty() || typed.any { it.isWhitespace() }) return null
        val parts = runCatching { URI(if ("://" in typed) typed else "https://$typed") }.getOrNull() ?: return null
        val scheme = parts.scheme?.lowercase()
        val host = parts.host?.lowercase()
        if (scheme != "https" && scheme != "http" || host.isNullOrEmpty() || parts.rawUserInfo != null) return null
        val isLocal = host in local
        if (if (isLocal) !allowsLocal else "." !in host || host.startsWith(".") || host.endsWith(".")) return null
        val to = if (isLocal) "http" else "https"
        // A port typed for plain HTTP isn't where HTTPS is.
        val port = parts.port.takeUnless { it == -1 || to == "https" && it == 443 || it == 80 && scheme == "http" }
        return "$to://$host" + (port?.let { ":$it" } ?: "")
    }

    fun looksLikeEmail(text: String) = Regex("""[^\s@]+@[^\s@]+\.[^\s@]+""").matches(text.trim())

    /** The link in a text someone shared or typed, if there is one: `packages/api/src/urls.ts` has the same rule. */
    fun link(text: String): String? {
        val trimmed = text.trim()
        if (isLink(trimmed)) return trimmed
        return Regex("""https?://[^\s<>"']+""", RegexOption.IGNORE_CASE).find(trimmed)?.value?.replace(Regex("""[.,;:!?)\]}]+$"""), "")
    }

    fun isLink(text: String) =
        Regex("""https?://\S+""", RegexOption.IGNORE_CASE).matches(text) ||
            Regex("""(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(/\S*)?""", RegexOption.IGNORE_CASE).matches(text)

    /** An address a browser opens. Saved ones come from the web, so anything else, such as `javascript:`, is left alone. */
    fun web(text: String?): String? = text?.takeIf { Regex("""https?://[^\s/?#]+\S*""", RegexOption.IGNORE_CASE).matches(it) }
}

private val random = SecureRandom()

/** A UUIDv7, whose first bits are the time, so ids made later sort later. */
fun newId(now: Long = System.currentTimeMillis()): String {
    val bytes = ByteArray(16).also(random::nextBytes)
    for (index in 0 until 6) bytes[index] = (now shr (40 - index * 8)).toByte()
    bytes[6] = (0x70 or (bytes[6].toInt() and 0x0F)).toByte()
    bytes[8] = (0x80 or (bytes[8].toInt() and 0x3F)).toByte()
    val hex = bytes.joinToString("") { "%02x".format(it) }
    return listOf(0..7, 8..11, 12..15, 16..19, 20..31).joinToString("-") { hex.substring(it) }
}
