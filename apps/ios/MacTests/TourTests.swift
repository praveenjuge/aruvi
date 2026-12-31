import AppKit
import AruviKit
import SwiftUI
import XCTest
@testable import Aruvi

/// Pictures of the Mac's pages, to look at. PICTURES says where they go, and PORT where a local Aruvi is.
@MainActor final class TourTests: XCTestCase {
    static func keep(_ window: NSWindow, as name: String) throws {
        guard let folder = ProcessInfo.processInfo.environment["ARUVI_PICTURES"] else { return }
        // Drawing a form again leaves it empty, so this is the window as the screen has it. The SDK hides the call, and an app may still use it on itself.
        typealias Shot = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
        let call = try XCTUnwrap(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage"))
        let image = try XCTUnwrap(unsafeBitCast(call, to: Shot.self)(.null, 8, UInt32(window.windowNumber), 1)?.takeRetainedValue(), "The window isn't on the screen")
        let picture = NSBitmapImageRep(cgImage: image)
        try picture.representation(using: .png, properties: [:])!.write(to: URL(filePath: folder).appending(path: "\(name).png"))
    }

    func testTour() async throws {
        let settings = ProcessInfo.processInfo.environment
        guard settings["ARUVI_PICTURES"] != nil, let address = settings["ARUVI_ADDRESS"], let email = settings["ARUVI_EMAIL"], let password = settings["ARUVI_PASSWORD"] else { throw XCTSkip("Nowhere to keep the pictures") }
        let home = try XCTUnwrap(settings["ARUVI_HOME"], "Run ./test.sh mac")
        // Another test's changes would go to this library otherwise.
        Disk(root: URL(filePath: home, directoryHint: .isDirectory)).wipe()
        let account = try await Client(origin: URL(string: address)!).signIn(email: email, password: password)
        let store = Store(account)
        await store.sync()
        let session = Session()
        session.open(account)
        let folder = store.folders.first
        let item = store.items.values.first { $0.type == .link }
        let found = SignInView.Found(origin: URL(string: "https://aruvi.example.com")!, canRegister: true, emailWorks: true, isNew: false)
        let pages: [(String, CGSize, AnyView)] = [
            ("settings", CGSize(width: 520, height: 560), AnyView(SettingsView())),
            ("devices", CGSize(width: 520, height: 560), AnyView(DevicesView())),
            ("storage", CGSize(width: 520, height: 560), AnyView(StorageView())),
            ("folders", CGSize(width: 700, height: 560), AnyView(FoldersView())),
            ("tags", CGSize(width: 700, height: 560), AnyView(TagsView())),
            ("highlights", CGSize(width: 700, height: 560), AnyView(HighlightsView())),
            ("shuffle", CGSize(width: 700, height: 560), AnyView(ShuffleView())),
            ("activity", CGSize(width: 700, height: 560), AnyView(ActivityView())),
            ("details", CGSize(width: 460, height: 620), AnyView(DetailsView(id: item?.id ?? ""))),
            ("delete-account", CGSize(width: 520, height: 560), AnyView(DeleteAccountView())),
            ("choose-folder", CGSize(width: 260, height: 340), AnyView(FolderChooser(folders: store.folders, selected: folder?.id, make: { _ in }) { _ in })),
            ("choose-tags", CGSize(width: 260, height: 340), AnyView(TagChooser(known: store.tags.map(\.name), tags: .constant(["design"])))),
            ("sign-in-password", CGSize(width: 440, height: 560), AnyView(PasswordView(found: found, email: ""))),
            ("sign-in-forgot", CGSize(width: 440, height: 560), AnyView(EmailLinkView(kind: .reset, found: found, email: .constant(""))))
        ]
        for dark in [false, true] {
            for (name, size, page) in pages {
                let window = NSWindow(contentRect: CGRect(origin: .zero, size: size), styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)
                window.isReleasedWhenClosed = false
                window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
                window.contentViewController = NSHostingController(rootView: NavigationStack { page }.environment(store).environment(session).environment(Navigator()).frame(width: size.width, height: size.height))
                window.orderFront(nil)
                try await Task.sleep(for: .milliseconds(1200))
                try Self.keep(window, as: dark ? "\(name)-dark" : name)
                window.contentViewController = nil
                window.close()
            }
        }
        store.stop()
        session.store?.stop()
        try? await store.client.signOut()
    }
}
