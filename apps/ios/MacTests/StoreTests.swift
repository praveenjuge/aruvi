import AppKit
import AruviKit
import SwiftUI
import XCTest
@testable import Aruvi

/// Drawn as the window in front, without taking the screen from whoever runs this.
private final class FrontWindow: NSWindow {
    override var isKeyWindow: Bool { true }
    override var isMainWindow: Bool { true }
    // What AppKit asks before it draws the window's buttons and tint. Only this test has it, never the app.
    @objc(_hasActiveAppearance) var hasActiveAppearance: Bool { true }
    @objc(_hasKeyAppearance) var hasKeyAppearance: Bool { true }
    @objc(_hasMainAppearance) var hasMainAppearance: Bool { true }
}

/// Takes the Mac App Store's pictures of the sample library. `store/pictures.sh` runs it.
@MainActor final class StoreTests: XCTestCase {
    func testPictures() async throws {
        let settings = ProcessInfo.processInfo.environment
        guard settings["ARUVI_STORE"] != nil, let address = settings["ARUVI_ADDRESS"], let email = settings["ARUVI_EMAIL"], let password = settings["ARUVI_PASSWORD"] else { throw XCTSkip("Only for the store") }
        Disk(root: URL(filePath: try XCTUnwrap(settings["ARUVI_HOME"]), directoryHint: .isDirectory)).wipe()
        let store = Store(try await Client(origin: URL(string: address)!).signIn(email: email, password: password))
        await store.sync()
        let found = try await store.client.items(q: "yosemite").items
        let article = try XCTUnwrap(found.first { $0.title.contains("Yosemite") }).id
        for (name, path, isDark) in [("1-everything", "everything", false), ("2-reader", "item/\(article)", false), ("3-search", "search?q=japan", false), ("4-read-later", "later", false), ("5-dark", "item/\(article)", true)] {
            // 1280 × 800, which is 2560 × 1600 on a Retina screen.
            let size = CGSize(width: 1280, height: 800)
            let window = FrontWindow(contentRect: CGRect(origin: CGPoint(x: 40, y: 40), size: size), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
            window.contentViewController = NSHostingController(rootView: MainView().environment(store).environment(Session()).frame(minWidth: MainView.leastWidth, minHeight: 420))
            window.setContentSize(size)
            window.orderFront(nil)
            try await Task.sleep(for: .seconds(1))
            Doorway.shared.url = URL(string: "aruvi://\(path)")
            try await Task.sleep(for: .seconds(4))
            try TourTests.keep(window, as: name)
            window.contentViewController = nil
            window.close()
        }
        store.stop()
        try? await store.client.signOut()
    }
}
