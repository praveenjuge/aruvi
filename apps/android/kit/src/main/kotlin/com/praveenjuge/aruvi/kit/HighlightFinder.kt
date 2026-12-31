package com.praveenjuge.aruvi.kit

/**
 * Finds highlights in a text the way the web's reader does (`apps/web/src/components/Reader.ts`): by the quote and the
 * words before it, with every space left out, since the web and the phone lay the same page out differently.
 *
 * `skipping` are the parts the page doesn't have, such as the bullets this app draws.
 */
class HighlightFinder(text: CharSequence, skipping: List<IntRange> = emptyList()) {
    private val offsets = text.indices.filter { at -> !isSpace(text[at]) && text[at] != '\uFFFC' && skipping.none { at in it } }.toIntArray()
    private val squashed = String(CharArray(offsets.size) { text[offsets[it]] })

    fun find(quote: String, prefix: String): IntRange? {
        val key = squash(quote).ifEmpty { return null }
        val before = squash(prefix).takeLast(40)
        val start = squashed.indexOf(before + key).takeIf { before.isNotEmpty() && it >= 0 }?.plus(before.length) ?: squashed.indexOf(key).takeIf { it >= 0 } ?: return null
        return offsets[start]..offsets[start + key.length - 1]
    }

    private companion object {
        fun squash(text: String) = text.filterNot(::isSpace)

        /** What `\s` matches in JavaScript. */
        fun isSpace(letter: Char) = letter in '\u0009'..'\u000D' || letter in '\u2000'..'\u200A' || letter in " \u00A0\u1680\u2028\u2029\u202F\u205F\u3000\uFEFF"
    }
}
