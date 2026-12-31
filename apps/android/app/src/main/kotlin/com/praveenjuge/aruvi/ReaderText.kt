package com.praveenjuge.aruvi

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.style.*
import android.view.View
import androidx.core.graphics.drawable.toDrawable
import com.praveenjuge.aruvi.kit.Address
import com.praveenjuge.aruvi.kit.Highlight
import com.praveenjuge.aruvi.kit.HighlightFinder
import com.praveenjuge.aruvi.kit.ItemLink
import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.ext.gfm.tables.TableCell
import org.commonmark.ext.gfm.tables.TableRow
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.*
import org.commonmark.parser.Parser

/**
 * Draws a page's saved markdown as native text. The page is untrusted: nothing in it runs, its HTML is dropped, and its
 * links open only web and mail addresses.
 */
class ReaderText(private val style: Style, private val open: (String) -> Unit, private val tap: (String) -> Unit) {
    /** Sizes are in pixels. */
    class Style(val text: Int, val muted: Int, val tint: Int, val code: Int, val highlight: Int, val size: Float, val width: Int)

    private val out = SpannableStringBuilder()
    private var pictures = emptyMap<String, Bitmap>()
    private val step = (style.size * 1.5f).toInt()

    fun write(markdown: String, links: List<ItemLink>, pictures: Map<String, Bitmap>, highlights: List<Highlight>): Spannable {
        out.clear()
        this.pictures = pictures
        children(parser.parse(linkingItems(markdown, links)), 0)
        val finder = HighlightFinder(out, drawn(out))
        for (one in highlights) finder.find(one.quote, one.prefix)?.let { at -> out.setSpan(HighlightSpan(one.id), at.first, at.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
        return out
    }

    /** Something this app drew and the page doesn't have, such as a list's bullets. */
    private class Drawn

    private inner class HighlightSpan(val id: String) : ClickableSpan() {
        override fun onClick(view: View) = tap(id)
        override fun updateDrawState(paint: TextPaint) { paint.bgColor = style.highlight }
    }
    private inner class LinkSpan(val url: String) : ClickableSpan() {
        override fun onClick(view: View) = open(url)
        override fun updateDrawState(paint: TextPaint) { paint.color = style.tint }
    }

    private class Space(private val before: Int, private val after: Int) : LineHeightSpan {
        override fun chooseHeight(text: CharSequence, start: Int, end: Int, top: Int, height: Int, font: Paint.FontMetricsInt) {
            text as Spanned
            if (start <= text.getSpanStart(this)) { font.ascent -= before; font.top -= before }
            if (end >= text.getSpanEnd(this)) { font.descent += after; font.bottom += after }
        }
    }
    private class Block(private val color: Int) : LineBackgroundSpan {
        override fun drawBackground(canvas: Canvas, paint: Paint, left: Int, right: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, line: Int) {
            val old = paint.color
            paint.color = color
            canvas.drawRect(left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat(), paint)
            paint.color = old
        }
    }

    private fun span(start: Int, vararg spans: Any) { if (out.length > start) for (one in spans) out.setSpan(one, start, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
    private fun drawn(text: String) { val start = out.length; out.append(text); span(start, Drawn(), ForegroundColorSpan(style.muted)) }

    /** One paragraph. Its spans take in the line's end, or the space after it wouldn't show. */
    private fun paragraph(vararg spans: Any, before: Float = 0f, after: Float = 0.8f, write: () -> Unit) {
        if (out.isNotEmpty() && !out.endsWith("\n")) out.append("\n")
        val start = out.length
        write()
        if (out.length == start) return
        out.append("\n")
        span(start, Space((style.size * before).toInt(), (style.size * after).toInt()), *spans)
    }

    private fun children(node: Node, depth: Int) { var child = node.firstChild; while (child != null) { block(child, depth); child = child.next } }

    private fun block(node: Node, depth: Int) {
        val indent = if (depth > 0) arrayOf<Any>(LeadingMarginSpan.Standard(depth * step)) else emptyArray()
        when (node) {
            is Heading -> paragraph(RelativeSizeSpan(when (node.level) { 1 -> 1.35f; 2 -> 1.2f; else -> 1.08f }), StyleSpan(Typeface.BOLD), *indent, before = 0.5f, after = 0.5f) { inlines(node) }
            is Paragraph -> paragraph(*indent) { inlines(node) }
            is BulletList, is OrderedList -> {
                var number = (node as? OrderedList)?.markerStartNumber ?: 0
                var item = node.firstChild
                while (item != null) { listItem(item, if (node is OrderedList) "${number++}." else "•", depth + 1); item = item.next }
            }
            is BlockQuote -> {
                val start = out.length
                children(node, depth + 1)
                span(start, ForegroundColorSpan(style.muted))
            }
            is FencedCodeBlock -> code(node.literal, indent)
            is IndentedCodeBlock -> code(node.literal, indent)
            is ThematicBreak -> paragraph(AlignmentSpan.Standard(Layout.Alignment.ALIGN_CENTER)) { drawn("⁂") }
            is HtmlBlock -> plain(node.literal).takeIf { it.isNotBlank() }?.let { text -> paragraph(*indent) { out.append(text.trim()) } }
            is TableRow -> paragraph(*indent, after = 0.35f) {
                var cell = node.firstChild
                while (cell != null) {
                    val start = out.length
                    inlines(cell)
                    if ((cell as? TableCell)?.isHeader == true) span(start, StyleSpan(Typeface.BOLD))
                    cell = cell.next
                    if (cell != null) drawn("   ")
                }
            }
            else -> children(node, depth)
        }
    }

    private fun listItem(item: Node, mark: String, depth: Int) {
        var child = item.firstChild
        paragraph(LeadingMarginSpan.Standard((depth - 1) * step, depth * step), TabStopSpan.Standard(step), after = 0.35f) {
            drawn("$mark\t")
            (child as? Paragraph)?.let { inlines(it); child = it.next }
        }
        while (child != null) { block(child, depth); child = child.next }
    }

    private fun code(text: String, indent: Array<Any>) = paragraph(TypefaceSpan("monospace"), RelativeSizeSpan(0.88f), Block(style.code), *indent) { out.append(text.trimEnd('\n')) }

    private fun inlines(node: Node) { var child = node.firstChild; while (child != null) { inline(child); child = child.next } }

    private fun inline(node: Node) {
        val start = out.length
        when (node) {
            is Text -> out.append(node.literal)
            is SoftLineBreak -> out.append(" ")
            is HardLineBreak -> out.append("\n")
            is Code -> { out.append(node.literal); span(start, TypefaceSpan("monospace"), RelativeSizeSpan(0.9f), BackgroundColorSpan(style.code)) }
            is Emphasis -> { inlines(node); span(start, StyleSpan(Typeface.ITALIC)) }
            is StrongEmphasis -> { inlines(node); span(start, StyleSpan(Typeface.BOLD)) }
            is Strikethrough -> { inlines(node); span(start, StrikethroughSpan()) }
            is Link -> { inlines(node); if (opens(node.destination)) span(start, LinkSpan(node.destination)) }
            is Image -> pictures[node.destination]?.let(::picture)
            is HtmlInline -> Unit
            else -> inlines(node)
        }
    }

    /** As wide as the text at most, and never taller than most of a screen. */
    private fun picture(bitmap: Bitmap) {
        val width = minOf(bitmap.width, style.width)
        val scale = minOf(1f, style.width * 1.5f / (bitmap.height.toFloat() * width / bitmap.width))
        val drawable = bitmap.toDrawable(android.content.res.Resources.getSystem())
        drawable.setBounds(0, 0, (width * scale).toInt(), (bitmap.height.toFloat() * width / bitmap.width * scale).toInt())
        val start = out.length
        out.append("\uFFFC")
        span(start, ImageSpan(drawable))
    }

    companion object {
        const val SCHEME = "aruvi"
        private val parser = Parser.builder().extensions(listOf(TablesExtension.create(), StrikethroughExtension.create())).build()

        fun opens(link: String) = link.substringBefore(":", "").lowercase() in listOf("http", "https", "mailto", SCHEME)

        private fun plain(html: String) = html.replace(Regex("(?is)<(script|style)\\b.*?</\\1\\s*>"), "").replace(Regex("(?s)<[^>]*>"), "")

        /** The pictures in a text, in order, so they can be fetched before they're drawn. */
        fun pictures(markdown: String): List<String> = buildList {
            parser.parse(markdown).accept(object : AbstractVisitor() {
                override fun visit(image: Image) { add(image.destination) }
            })
        }.filter { it.startsWith("/") || Address.web(it) != null }.distinct()

        /** Turns `[[title]]` into a link to that item, when there is one. */
        fun linkingItems(markdown: String, links: List<ItemLink>): String = if (links.isEmpty()) markdown else
            Regex("""\[\[([^\[\]\n|]{1,200})(?:\|([^\[\]\n]{0,200}))?]]""").replace(markdown) { match ->
                val title = match.groupValues[1].trim()
                val id = links.firstOrNull { it.label.equals(title, ignoreCase = true) }?.item?.id ?: return@replace match.value
                "[${match.groupValues[2].trim().ifEmpty { title }}]($SCHEME://item/$id)"
            }

        private fun drawn(text: Spanned) = text.getSpans(0, text.length, Drawn::class.java).map { text.getSpanStart(it) until text.getSpanEnd(it) }

        /** The quote and prefix a selection makes, without anything this app drew. Nothing for one too short to find again. */
        fun quote(text: Spanned, start: Int, end: Int): Pair<String, String>? {
            val drawn = drawn(text)
            fun plain(range: IntRange) = range.filter { at -> text[at] != '\uFFFC' && drawn.none { at in it } }.joinToString("") { text[it].toString() }
            val quote = plain(start until end).trim()
            return if (quote.length < 2) null else quote.take(5000) to plain(maxOf(0, start - 200) until start).takeLast(80)
        }
    }
}
