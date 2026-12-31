@testable import AruviKit
import Foundation
import Testing
#if os(macOS)
import AppKit
#else
import UIKit
#endif

@MainActor struct ReaderTests {
    private func found(_ quote: String, _ prefix: String = "", in text: String) -> String? {
        HighlightFinder(text).range(quote: quote, prefix: prefix).map { (text as NSString).substring(with: $0) }
    }

    @Test func `a quote is found whatever the spaces`() {
        #expect(found("two words", in: "Some two\n\n  words here") == "two\n\n  words")
        #expect(found("twowords", in: "a two\u{00A0}words") == "two\u{00A0}words")
        #expect(found("missing", in: "nothing") == nil)
        #expect(found("  ", in: "nothing") == nil)
    }

    @Test func `the words before pick the right one of two`() {
        let text = "the cat sat. A dog ran, the cat slept."
        #expect(HighlightFinder(text).range(quote: "the cat", prefix: "")?.location == 0)
        #expect(HighlightFinder(text).range(quote: "the cat", prefix: "A dog\nran, ")?.location == 24)
        // Only the last 40 letters before it count, and a prefix that isn't there falls back to the first.
        #expect(HighlightFinder(text).range(quote: "the cat", prefix: "elsewhere")?.location == 0)
    }

    @Test func `emoji and letters beyond the first plane keep their places`() {
        #expect(found("🎉 done", in: "👩‍👩‍👧 yes 🎉  done!") == "🎉  done")
        #expect(found("அருவி", in: "இது அருவி.") == "அருவி")
    }

    @Test func `a highlight made on the web is painted across a list, without its bullets`() {
        let page = ReaderText.render("Intro\n\n- First thing\n- Second thing", highlights: [Highlight(id: "h", itemId: "i", quote: "First thing\nSecond", prefix: "Intro\n")])
        #expect(page.string == "Intro\n•\tFirst thing\n•\tSecond thing")
        var painted = NSRange()
        #expect(page.attribute(.aruviHighlight, at: 8, longestEffectiveRange: &painted, in: NSRange(location: 0, length: page.length)) as? String == "h")
        #expect((page.string as NSString).substring(with: painted) == "First thing\n•\tSecond")
        #expect(ReaderText.quote(painted, in: page)?.quote == "First thing\nSecond")
        #expect(ReaderText.quote(painted, in: page)?.prefix == "Intro\n")
    }

    @Test func `nothing in a page runs or leads anywhere but the web`() {
        let page = ReaderText.render("""
        # Title

        <script>alert(1)</script>

        Hello <b onclick="x()">bold</b> [bad](javascript:alert(1)) [good](https://example.com) ![pic](https://example.com/a.png)

        1. one
        2. two

        | A | B |
        |---|---|
        | c | d |
        """)
        #expect(!page.string.contains("alert") && !page.string.contains("<"))
        #expect(page.string.contains("Hello bold bad good"))
        #expect(page.string.contains("1.\tone\n2.\ttwo\nA   B\nc   d"))
        var links: [String] = []
        page.enumerateAttribute(.link, in: NSRange(location: 0, length: page.length)) { value, _, _ in if let url = value as? URL { links.append(url.absoluteString) } }
        #expect(links == ["https://example.com"])
        #expect(ReaderText.pictures(in: "![a](https://example.com/a.png) ![b](file:///etc/passwd)") == ["https://example.com/a.png"])
    }

    @Test func `a note links to the items it names`() {
        let links = [ItemLink(label: "My page", item: .init(id: "abc")), ItemLink(label: "Lost", item: nil)]
        #expect(ReaderText.linkingItems(in: "See [[my page|this]] and [[Lost]]", links) == "See [this](aruvi://item/abc) and [[Lost]]")
    }
}
