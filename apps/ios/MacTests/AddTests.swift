import AppKit
import AruviKit
import SwiftUI
import XCTest
@testable import Aruvi

/// The window that saves something new.
@MainActor final class AddTests: XCTestCase {
    private var window: NSWindow!
    private var store: Store!

    override func setUp() async throws {
        let home = try XCTUnwrap(ProcessInfo.processInfo.environment["ARUVI_HOME"], "Run ./test.sh mac")
        Disk(root: URL(filePath: home, directoryHint: .isDirectory)).wipe()
        AddWindow.Draft.forget()
        store = Store(Account(origin: URL(string: "http://localhost:9")!, email: "someone@aruvi.test", cookie: ""))
        try await open()
    }
    override func tearDown() async throws {
        shut()
        store.stop()
        AddWindow.Draft.forget()
    }

    private func open() async throws {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 360), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = NSHostingController(rootView: AddWindow().environment(store))
        window.setContentSize(NSSize(width: 480, height: 360))
        // The tests look for ink on paper, and a placeholder is faint in the dark.
        window.appearance = NSAppearance(named: .aqua)
        window.makeKeyAndOrderFront(nil)
        try await settle()
    }
    private func shut() {
        window.contentViewController = nil
        window.close()
    }
    private func settle() async throws { try await Task.sleep(for: .milliseconds(500)) }

    private func field() throws -> NSTextView {
        func find(_ view: NSView) -> NSTextView? { view as? AddText.TextView ?? view.subviews.lazy.compactMap(find).first }
        return try XCTUnwrap(find(window.contentView!))
    }
    private func type(_ text: String) async throws {
        try field().insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
        try await settle()
    }
    /// Where there's anything on the first line of what's typed, from its left edge.
    private func ink() throws -> ClosedRange<Int>? {
        let view = window.contentView!
        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: picture)
        let scale = picture.pixelsWide / Int(view.bounds.width)
        let paper = picture.colorAt(x: 4, y: 24 * scale)!
        let found = (8..<Int(view.bounds.width) - 24).filter { x in
            (18..<34).contains { y in abs(picture.colorAt(x: x * scale, y: y * scale)!.brightnessComponent - paper.brightnessComponent) > 0.25 }
        }
        return found.isEmpty ? nil : found.first!...found.last!
    }

    func testTypingStartsAtTheLeftAndThePlaceholderGoes() async throws {
        XCTAssertTrue(window.firstResponder === (try field()), "It can be typed in at once")
        let before = try XCTUnwrap(ink(), "The placeholder")
        XCTAssertGreaterThan(before.upperBound, 150)
        try await type("ab")
        let after = try XCTUnwrap(ink())
        XCTAssertLessThan(after.lowerBound, 26, "It starts at the left")
        XCTAssertLessThan(after.upperBound, 60, "Nothing is left of the placeholder")
    }

    func testRightToLeftWordsStartAtTheRight() async throws {
        try await type("\u{0645}\u{0631}\u{062d}\u{0628}\u{0627}")
        XCTAssertGreaterThan(try XCTUnwrap(ink()).lowerBound, 300)
    }

    func testWhatIsTypedIsThereNextTime() async throws {
        try await type("Half a thought")
        shut()
        try await settle()
        try await open()
        XCTAssertEqual(try field().string, "Half a thought")
        let first = window!
        try await open()
        try await type("Another")
        for window in [first, window!] {
            window.contentViewController = nil
            window.close()
        }
        try await settle()
        XCTAssertEqual(Set(AddWindow.Draft.left.map(\.text)), ["Half a thought", "Another"], "Two windows, and neither is lost")
    }

    func testSavingMakesANoteOrALink() async throws {
        for (text, type) in [("Buy milk", ItemType.note), ("example.com/page", .link)] {
            try await self.type(text)
            let save = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36))
            XCTAssertTrue(window.performKeyEquivalent(with: save), "\u{2318}Return saves")
            try await settle()
            XCTAssertTrue(store.items.values.contains { $0.type == type }, text)
            XCTAssertEqual(try field().string, "")
        }
    }

    func testFilesAreSavedToo() async throws {
        shut()
        let draft = AddWindow.Draft()
        let picture = try XCTUnwrap(NSImage(named: "Icon")?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) })
        draft.files = [.init(data: picture, name: "One.png", mime: "image/png", picture: NSImage(data: picture)), .init(data: Data("%PDF-1.4".utf8), name: "Two.pdf", mime: "application/pdf")]
        draft.close()
        try await open()
        try TourTests.keep(window, as: "add-files")
        let save = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36))
        XCTAssertTrue(window.performKeyEquivalent(with: save))
        try await settle()
        XCTAssertEqual(Set(store.items.values.map(\.type)), [.image, .pdf])
    }

    /// Every form's field is this one. A Mac's own starts at the far right, after its title.
    func testAFormsFieldStartsAtTheLeft() async throws {
        for text in ["", "ab"] {
            window.contentViewController = NSHostingController(rootView: Form { FormField("Folder name", text: .constant(text)) }.formStyle(.grouped).frame(width: 480, height: 200))
            try await settle()
            let field = try XCTUnwrap(Self.textField(in: window.contentView!))
            XCTAssertNotEqual(field.alignment, .right)
            XCTAssertLessThan(field.convert(field.bounds, to: nil).minX, 60, "It starts at the left")
            XCTAssertGreaterThan(field.frame.width, 300, "It has the whole row")
            XCTAssertEqual(field.placeholderString ?? field.placeholderAttributedString?.string, "Folder name")
        }
    }
    private static func textField(in view: NSView) -> NSTextField? {
        if let field = view as? NSTextField, field.isEditable { return field }
        return view.subviews.lazy.compactMap(textField).first
    }
}
