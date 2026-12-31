package com.praveenjuge.aruvi.kit

/** The files a library takes, told by how they start: a name can say anything. */
enum class FileKind(val mime: String, val ending: String) {
    Pdf("application/pdf", "pdf"), Jpeg("image/jpeg", "jpg"), Png("image/png", "png"), Gif("image/gif", "gif"), Webp("image/webp", "webp");

    companion object {
        const val HEAD = 12
        const val LIMIT = 50L shl 20

        fun of(head: ByteArray): FileKind? {
            fun has(text: String, at: Int = 0) = head.size >= at + text.length && text.indices.all { head[at + it] == text[it].code.toByte() }
            return when {
                has("%PDF-") -> Pdf
                has("\u00FF\u00D8\u00FF") -> Jpeg
                has("\u0089PNG\r\n") -> Png
                has("GIF8") -> Gif
                has("RIFF") && has("WEBP", 8) -> Webp
                else -> null
            }
        }
    }
}
