import AppKit
import AruviKit
import SwiftUI
import XCTest
@testable import Aruvi

/// Colours, measured from what's drawn.
@MainActor final class LookTests: XCTestCase {
    private var store: Store!

    override func setUp() async throws {
        store = Store(Account(origin: URL(string: "http://localhost:9")!, email: "someone@aruvi.test", cookie: ""))
    }
    override func tearDown() async throws { store.stop() }

    private func draw(_ view: some View, dark: Bool, size: CGSize) throws -> NSBitmapImageRep {
        let host = NSHostingView(rootView: view.environment(store).environment(Navigator()).frame(width: size.width, height: size.height))
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        host.frame = CGRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        let picture = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: picture)
        return picture
    }
    private func colour(_ picture: NSBitmapImageRep, _ x: Double, _ y: Double) throws -> [CGFloat] {
        let colour = try XCTUnwrap(picture.colorAt(x: Int(Double(picture.pixelsWide - 1) * x), y: Int(Double(picture.pixelsHigh - 1) * y))?.usingColorSpace(.sRGB))
        return [colour.redComponent, colour.greenComponent, colour.blueComponent]
    }
    private func apart(_ a: [CGFloat], _ b: [CGFloat]) -> CGFloat { zip(a, b).map { abs($0 - $1) }.max()! }
    private func light(_ colour: [CGFloat]) -> CGFloat {
        let parts = colour.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]
    }
    private func contrast(_ a: [CGFloat], _ b: [CGFloat]) -> CGFloat {
        let (one, two) = (light(a), light(b))
        return (max(one, two) + 0.05) / (min(one, two) + 0.05)
    }
    private func plain(_ colour: Color, dark: Bool) throws -> [CGFloat] { try self.colour(draw(colour, dark: dark, size: CGSize(width: 10, height: 10)), 0.5, 0.5) }

    func testCardsStandOutFromThePage() throws {
        for dark in [false, true] {
            let page = try plain(.page, dark: dark)
            for type in [ItemType.note, .link, .pdf, .image] {
                let item = Item(id: "a", type: type, title: "Title", note: type == .note ? "Words" : "")
                let card = try draw(ItemCard(item: item), dark: dark, size: CGSize(width: 200, height: 190))
                let (above, below) = try (colour(card, 0.9, 0.55), colour(card, 0.9, 0.95))
                XCTAssertLessThan(apart(above, below), 0.01, "\(type), dark \(dark): both halves are one card")
                XCTAssertGreaterThan(apart(above, page), 0.03, "\(type), dark \(dark): the card isn't the page")
            }
        }
    }

    func testAPickedRowsIconIsWhite() throws {
        for dark in [false, true] {
            let folder = Folder(id: "f", name: "Folder")
            for (name, row) in [("place", AnyView(IconImage(.everything))), ("folder", AnyView(FolderLabel(folder: folder).labelStyle(.iconOnly))), ("tag", AnyView(IconImage(.tag)))] {
                let size = CGSize(width: 24, height: 24)
                // Orange stands for the colour the list would give it.
                let picture = try draw(ZStack { Color.selected; row.font(.title).foregroundStyle(.orange).environment(\.isLit, true) }, dark: dark, size: size)
                var lightest: CGFloat = 0
                for x in 0..<picture.pixelsWide { for y in 0..<picture.pixelsHigh {
                    let colour = picture.colorAt(x: x, y: y)!.usingColorSpace(.sRGB)!
                    lightest = max(lightest, min(colour.redComponent, colour.greenComponent, colour.blueComponent))
                } }
                XCTAssertGreaterThan(lightest, 0.9, "\(name), dark \(dark)")
            }
        }
    }

    func testWhiteIsEasyToReadOnWhatsPicked() throws {
        for dark in [false, true] { XCTAssertGreaterThanOrEqual(try contrast([1, 1, 1], plain(.selected, dark: dark)), 4.5) }
    }

    func testTheAppsIconIsThere() { XCTAssertNotNil(NSImage(named: "Icon"), "The picture above signing in") }
}
