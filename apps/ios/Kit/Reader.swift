import SwiftUI

public extension NSAttributedString.Key {
    /// Marks what this app drew and the page doesn't have, such as a list's bullets.
    static let aruviDrawn = NSAttributedString.Key("aruvi.drawn")
    /// The id of the highlight drawn there, which can be clicked or tapped.
    #if os(macOS)
    static let aruviHighlight = NSAttributedString.Key("aruvi.highlight")
    #else
    static let aruviHighlight = NSAttributedString.Key.textItemTag
    #endif
}

/// Draws a page's saved markdown as native text. The page is untrusted: nothing in it runs, its HTML is dropped, and
/// its links open only web and mail addresses.
@MainActor public struct ReaderText {
    public struct Style {
        #if os(macOS)
        public var text: NSColor = .labelColor
        public var muted: NSColor = .secondaryLabelColor
        public var tint: NSColor = .controlAccentColor
        #else
        public var text: UIColor = .label
        public var muted: UIColor = .secondaryLabel
        public var tint: UIColor = .tintColor
        public var traits: UITraitCollection = .current
        #endif
        public var codeBackground: PlatformColor = .secondarySystemFill
        public var highlight: PlatformColor = .systemYellow
        public init() {}

        func font(_ textStyle: PlatformFont.TextStyle) -> PlatformFont {
            #if os(macOS)
            // A Mac's body text is for controls, and small for a page.
            let font = NSFont.preferredFont(forTextStyle: textStyle)
            return NSFont(descriptor: font.fontDescriptor, size: (font.pointSize * 1.2).rounded()) ?? font
            #else
            UIFont.preferredFont(forTextStyle: textStyle, compatibleWith: traits)
            #endif
        }
    }

    public static let itemScheme = "aruvi"

    /// The pictures in a text, in order, so they can be fetched before they're drawn.
    public static func pictures(in markdown: String) -> [String] {
        var seen: Set<String> = []
        return parse(markdown).runs.compactMap { $0.imageURL?.absoluteString }
            .filter { ($0.hasPrefix("/") || webAddress($0) != nil) && seen.insert($0).inserted }
    }

    public static func render(_ markdown: String, links: [ItemLink] = [], pictures: [String: PlatformImage] = [:], highlights: [Highlight] = [], style: Style = Style()) -> NSAttributedString {
        let out = Writer(pictures: pictures, style: style).write(parse(linkingItems(in: markdown, links)))
        paint(highlights, on: out, color: style.highlight)
        return out
    }

    private static func parse(_ markdown: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(allowsExtendedAttributes: false, interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)
        return (try? AttributedString(markdown: markdown, options: options)) ?? AttributedString(markdown)
    }

    /// Turns `[[title]]` into a link to that item, when there is one.
    static func linkingItems(in markdown: String, _ links: [ItemLink]) -> String {
        guard !links.isEmpty else { return markdown }
        return markdown.replacing(/\[\[([^\[\]\n|]{1,200})(?:\|([^\[\]\n]{0,200}))?\]\]/) { match in
            let title = match.output.1.trimmingCharacters(in: .whitespaces)
            let shown = match.output.2.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            guard let id = links.first(where: { $0.label.lowercased() == title.lowercased() })?.item?.id else { return String(match.output.0) }
            return "[\(shown.isEmpty ? title : shown)](\(itemScheme)://item/\(id))"
        }
    }

    // MARK: Highlights

    public static func drawnRanges(in text: NSAttributedString) -> [NSRange] {
        var ranges: [NSRange] = []
        text.enumerateAttribute(.aruviDrawn, in: NSRange(location: 0, length: text.length)) { value, range, _ in if value != nil { ranges.append(range) } }
        return ranges
    }

    static func paint(_ highlights: [Highlight], on text: NSMutableAttributedString, color: PlatformColor) {
        guard !highlights.isEmpty else { return }
        let finder = HighlightFinder(text.string, skipping: drawnRanges(in: text))
        for highlight in highlights {
            guard let range = finder.range(quote: highlight.quote, prefix: highlight.prefix) else { continue }
            text.addAttributes([.backgroundColor: color, .aruviHighlight: highlight.id], range: range)
        }
    }

    /// The quote and prefix a selection makes, without anything this app drew. Nothing for a selection too short to find again.
    public static func quote(_ range: NSRange, in text: NSAttributedString) -> (quote: String, prefix: String)? {
        func plain(_ range: NSRange) -> String {
            var kept = ""
            text.enumerateAttribute(.aruviDrawn, in: range) { drawn, part, _ in
                if drawn == nil { kept += (text.string as NSString).substring(with: part) }
            }
            return kept.replacing("\u{FFFC}", with: "")
        }
        let quote = plain(range).trimmingCharacters(in: .whitespacesAndNewlines)
        guard quote.count >= 2 else { return nil }
        let start = max(0, range.location - 200)
        return (String(quote.prefix(5000)), String(plain(NSRange(location: start, length: range.location - start)).suffix(80)))
    }
}

@MainActor private final class Writer {
    private let pictures: [String: PlatformImage]
    private let style: ReaderText.Style
    private let out = NSMutableAttributedString()

    init(pictures: [String: PlatformImage], style: ReaderText.Style) {
        self.pictures = pictures
        self.style = style
    }

    private struct Block {
        var header = 0
        var isCode = false
        var isQuote = false
        var isRule = false
        var depth = 0
        var item: Int?
        var ordinal: Int?
        var row: Int?
        var isHeaderRow = false
        var column = 0
        var identity: [Int] = []

        init(_ intent: PresentationIntent?) {
            for part in intent?.components ?? [] {
                identity.append(part.identity)
                switch part.kind {
                case .header(let level): header = level
                case .codeBlock: isCode = true
                case .blockQuote: isQuote = true
                case .thematicBreak: isRule = true
                case .listItem(let number): if item == nil { (item, ordinal) = (part.identity, number) }
                case .orderedList: depth += 1
                case .unorderedList:
                    if depth == 0 { ordinal = nil }
                    depth += 1
                case .tableRow: row = part.identity
                case .tableHeaderRow: (row, isHeaderRow) = (part.identity, true)
                case .tableCell(let index): column = index
                default: break
                }
            }
        }
    }

    func write(_ text: AttributedString) -> NSMutableAttributedString {
        var last: Block?
        var marked: Set<Int> = []
        for run in text.runs {
            let block = Block(run.presentationIntent)
            let isNew = last == nil || last!.identity != block.identity
            if isNew, let last {
                if let row = block.row, row == last.row {
                    add("   ", block, drawn: true)
                } else {
                    trimNewlines()
                    if out.length > 0 { out.append(NSAttributedString(string: "\n", attributes: attributes(last))) }
                }
            }
            if isNew, let item = block.item, marked.insert(item).inserted {
                add(block.ordinal.map { "\($0).\t" } ?? "•\t", block, drawn: true, muted: true)
            }
            last = block
            if block.isRule {
                add("⁂", block, drawn: true, muted: true)
                continue
            }
            if let address = run.imageURL?.absoluteString {
                if let picture = pictures[address] { attach(picture, alt: String(text[run.range].characters), block) }
                continue
            }
            let inline = run.inlinePresentationIntent ?? []
            var string = String(text[run.range].characters)
            if inline.contains(.blockHTML) { string = String(string.replacing(/(?is)<(script|style)\b.*?<\/\1\s*>/, with: "")) }
            if inline.contains(.inlineHTML) || inline.contains(.blockHTML) { string = String(string.replacing(/(?s)<[^>]*>/, with: "")) }
            guard !string.isEmpty else { continue }
            add(string, block, inline: inline, link: run.link)
        }
        trimNewlines()
        return out
    }

    private func trimNewlines() {
        while out.length > 0, out.string.hasSuffix("\n") { out.deleteCharacters(in: NSRange(location: out.length - 1, length: 1)) }
    }

    private func add(_ string: String, _ block: Block, inline: InlinePresentationIntent = [], link: URL? = nil, drawn: Bool = false, muted: Bool = false) {
        var attributes = attributes(block, inline: inline)
        if drawn { attributes[.aruviDrawn] = true }
        if muted { attributes[.foregroundColor] = style.muted }
        if let link, opens(link) {
            attributes[.link] = link
            attributes[.foregroundColor] = style.tint
        }
        out.append(NSAttributedString(string: string, attributes: attributes))
    }

    private func opens(_ link: URL) -> Bool {
        ["http", "https", "mailto", ReaderText.itemScheme].contains(link.scheme?.lowercased() ?? "")
    }

    private func attach(_ picture: PlatformImage, alt: String, _ block: Block) {
        let attachment = PictureAttachment()
        attachment.image = picture
        #if os(macOS)
        picture.accessibilityDescription = alt
        #else
        attachment.accessibilityLabel = alt
        #endif
        let part = NSMutableAttributedString(attachment: attachment)
        part.addAttributes(attributes(block), range: NSRange(location: 0, length: part.length))
        out.append(part)
    }

    private func attributes(_ block: Block, inline: InlinePresentationIntent = []) -> [NSAttributedString.Key: Any] {
        let isMono = block.isCode || inline.contains(.code)
        let textStyle: PlatformFont.TextStyle = switch block.header {
        case 0: isMono ? .callout : .body
        case 1: .title2
        case 2: .title3
        default: .headline
        }
        var font = style.font(textStyle)
        if isMono { font = .monospacedSystemFont(ofSize: font.pointSize, weight: .regular) }
        font = font.with(bold: block.header > 0 || block.isHeaderRow || inline.contains(.stronglyEmphasized), italic: inline.contains(.emphasized))

        let paragraph = NSMutableParagraphStyle()
        paragraph.lineHeightMultiple = block.header > 0 || block.isCode ? 1.1 : 1.25
        paragraph.paragraphSpacing = block.isCode ? 0 : block.item != nil ? font.pointSize * 0.35 : font.pointSize * 0.8
        paragraph.paragraphSpacingBefore = block.header > 0 ? font.pointSize * 0.5 : 0
        let step = style.font(.body).pointSize * 1.5
        let indent = CGFloat(block.depth) * step + (block.isQuote ? step : 0)
        paragraph.headIndent = indent
        paragraph.firstLineHeadIndent = block.item == nil ? indent : max(0, indent - step)
        paragraph.tabStops = [NSTextTab(textAlignment: .left, location: indent)]
        paragraph.defaultTabInterval = step
        if block.isRule { paragraph.alignment = .center }

        var attributes: [NSAttributedString.Key: Any] = [
            .font: font, .paragraphStyle: paragraph, .foregroundColor: block.isQuote ? style.muted : style.text
        ]
        if isMono { attributes[.backgroundColor] = style.codeBackground }
        if inline.contains(.strikethrough) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        return attributes
    }
}

private extension PlatformFont {
    func with(bold: Bool, italic: Bool) -> PlatformFont {
        var traits = fontDescriptor.symbolicTraits
        #if os(macOS)
        if bold { traits.insert(.bold) }
        if italic { traits.insert(.italic) }
        return NSFont(descriptor: fontDescriptor.withSymbolicTraits(traits), size: pointSize) ?? self
        #else
        if bold { traits.insert(.traitBold) }
        if italic { traits.insert(.traitItalic) }
        return fontDescriptor.withSymbolicTraits(traits).map { UIFont(descriptor: $0, size: pointSize) } ?? self
        #endif
    }
}

/// A picture as wide as the text at most, and never taller than a screen.
private final class PictureAttachment: NSTextAttachment {
    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: any NSTextLocation, textContainer: NSTextContainer?,
                                   proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        guard let image, image.size.width > 0 else { return .zero }
        let width = min(image.size.width, proposedLineFragment.width)
        let height = image.size.height * width / image.size.width
        let scale = min(1, 560 / height)
        return CGRect(x: 0, y: 0, width: width * scale, height: height * scale)
    }
}
