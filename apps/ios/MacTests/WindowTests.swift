import AppKit
import AruviKit
import SwiftUI
import XCTest
@testable import Aruvi

/// Opens the Mac app's own window at many sizes, and measures it. Nothing here moves the pointer or needs a server.
@MainActor final class WindowTests: XCTestCase {
    private var window: NSWindow!
    private var store: Store!
    private static let article = (1...30).map { "item\($0)" }

    override func setUp() async throws {
        let home = try XCTUnwrap(ProcessInfo.processInfo.environment["ARUVI_HOME"], "Run ./test.sh mac, which keeps this away from a real library")
        XCTAssertNotEqual(Bundle.main.bundleIdentifier, "com.praveenjuge.aruvi")
        let disk = Disk(root: URL(filePath: home, directoryHint: .isDirectory))
        disk.wipe()
        var library = Disk.Library()
        for (index, id) in Self.article.enumerated() {
            library.items[id] = Item(id: id, type: .note, title: "Note \(index)", note: Self.words, at: .now.addingTimeInterval(-Double(index)))
        }
        disk.keep(library)
        store = Store(Account(origin: URL(string: "http://localhost:9")!, email: "someone@aruvi.test", cookie: ""))
    }

    override func tearDown() async throws {
        store.stop()
        shut()
        UserDefaults.standard.removeObject(forKey: SignInWindow.key)
    }

    /// Its views have to go too, or they'd take the links meant for the next window.
    private func shut() {
        window?.contentViewController = nil
        window?.close()
    }

    /// What tends to widen a page: a table, a line of code and an address that has nowhere to break.
    private static let words = """
    Some words to read, as many as it takes to need more than one line in a column that isn't very wide at all.

    | One | Two | Three | Four | Five | Six |
    |---|---|---|---|---|---|
    | a fairly long cell | another long cell | and one more | still going | nearly there | done |

    ```
    let aVeryLongLineOfCode = thatGoes(on: and, on: and, on: withoutEver, stopping: because, itIs: code, andCode: doesThat)
    ```

    https://example.com/\(String(repeating: "a-long-address-", count: 20))
    """

    private func open(width: CGFloat, showing item: String? = nil) async throws {
        shut()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 700), styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = NSHostingController(rootView: MainView().environment(store).environment(Session()).frame(minWidth: MainView.leastWidth, minHeight: 420))
        window.setContentSize(NSSize(width: width, height: 700))
        window.orderFront(nil)
        try await settle { !columns.isEmpty }
        if let item { try await go("item/\(item)") }
    }

    private func go(_ path: String) async throws {
        Doorway.shared.url = URL(string: "aruvi://\(path)")
        try await settle { (reader != nil) == path.hasPrefix("item/") }
    }
    /// Waits for what should happen, then for the window to hold still: things slide into place, and slowly on GitHub's machines.
    private func settle(until done: () -> Bool) async throws {
        var (last, still) = ("", 0)
        for _ in 0..<150 where still < 6 {
            try await Task.sleep(for: .milliseconds(100))
            still = done() && about == last ? still + 1 : 0
            last = about
        }
    }

    private func all<V: NSView>(_ kind: V.Type) -> [V] {
        func walk(_ view: NSView) -> [V] { (view as? V).map { [$0] } ?? [] + view.subviews.flatMap(walk) }
        return walk(window.contentView!.superview!)
    }
    private func place(_ view: NSView) -> NSRect { view.convert(view.bounds, to: nil) }
    private var split: NSSplitView? { all(NSSplitView.self).first }
    private var columns: [NSRect] { split?.arrangedSubviews.filter { !$0.isHidden && !(split!.isSubviewCollapsed($0)) }.map(place) ?? [] }
    private var reader: NSRect? { all(ReaderTextView.PageTextView.self).first.map(place) }
    private var about: String { "window \(window.frame.width), columns \(columns.map { "\(Int($0.minX))–\(Int($0.maxX))" }), text \(reader.map { "\(Int($0.minX))–\(Int($0.maxX))" } ?? "none")" }

    func testNothingIsOpenAtFirst() async throws {
        try await open(width: 1200)
        XCTAssertNil(reader, about)
        XCTAssertEqual(columns.count, 2, about)
    }

    func testTheWindowIsSmallUntilSomeoneSignsIn() async throws {
        shut()
        let session = Session()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 700), styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = NSHostingController(rootView: RootView().environment(session))
        window.orderFront(nil)
        try await settle { window.frame.width == 440 }
        XCTAssertEqual(window.frame.width, 440, "It's small to sign in")
        session.open(store.account)
        try await settle { window.frame.width > 1000 }
        XCTAssertGreaterThan(window.frame.width, 1000, "It grows for the library")
        XCTAssertEqual(window.titleVisibility, .visible)
        session.store?.stop()
    }

    /// On a slow Mac the small page is laid out once more after signing in, and takes a size that was set too soon back.
    func testTheWindowGrowsWhenTheLibraryComesLate() async throws {
        shut()
        let pages = Pages()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 440, height: 600), styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = NSHostingController(rootView: LatePage(pages: pages))
        window.orderFront(nil)
        try await settle { window.frame.width == 440 }
        pages.isSignedIn = true
        try await Task.sleep(for: .milliseconds(300))
        pages.isLibrary = true
        try await settle { window.frame.width > 1000 }
        XCTAssertGreaterThan(window.frame.width, 1000, "It grows once the library is there")
        window.setContentSize(NSSize(width: 900, height: 640))
        let chosen = window.frame
        pages.isSignedIn = false
        try await Task.sleep(for: .milliseconds(300))
        pages.isLibrary = false
        try await settle { window.frame.width == 440 }
        XCTAssertEqual(window.frame.width, 440, "It's small again after signing out")
        pages.isSignedIn = true
        try await Task.sleep(for: .milliseconds(300))
        pages.isLibrary = true
        try await settle { window.frame == chosen }
        XCTAssertEqual(window.frame, chosen, "And back where it was")
    }

    func testAnItemOpensAndCloses() async throws {
        try await open(width: 1200, showing: "item3")
        XCTAssertNotNil(reader, about)
        let escape = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
        _ = window.performKeyEquivalent(with: escape)
        try await settle { reader == nil }
        XCTAssertNil(reader, "Esc closes it")
        try await go("item/item4")
        XCTAssertNotNil(reader, about)
        try await go("later")
        XCTAssertNil(reader, "Another place closes it")
    }

    func testEveryColumnStaysInsideTheWindow() async throws {
        for width in [MainView.leastWidth, 760, 880, 900, 940, 1000, 1100, 1400, 1700] as [CGFloat] {
            try await open(width: width)
            let before = columns
            try await go("item/item3")
            print("SIZE", width, about)
            let frame = window.contentView!.frame.width
            for column in columns {
                XCTAssertGreaterThanOrEqual(column.minX, -0.5, about)
                XCTAssertLessThanOrEqual(column.maxX, frame + 0.5, about)
            }
            guard let text = reader else { XCTFail("No text: \(about)"); continue }
            XCTAssertGreaterThanOrEqual(text.minX, 0, about)
            XCTAssertLessThanOrEqual(text.maxX, frame - 16, about)
            // The sidebar is where it was, and as wide.
            XCTAssertEqual(columns.first?.minX ?? -1, before.first?.minX ?? -2, accuracy: 0.5, about)
            XCTAssertEqual(columns.first?.width ?? -1, before.first?.width ?? -2, accuracy: 0.5, about)
        }
    }
}

@MainActor @Observable private final class Pages {
    var isSignedIn = false
    var isLibrary = false
}
private struct LatePage: View {
    let pages: Pages
    var body: some View {
        Group {
            if pages.isLibrary { Color.clear.frame(minWidth: MainView.leastWidth, minHeight: 420) } else { Color.clear.frame(width: SignInWindow.size.width).frame(minHeight: SignInWindow.size.height) }
        }
        .background(SignInWindow(isSignedIn: pages.isSignedIn))
    }
}
