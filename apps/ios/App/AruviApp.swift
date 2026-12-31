import AruviKit
import SwiftUI

@main struct AruviApp: App {
    #if os(macOS)
    @NSApplicationDelegateAdaptor private var delegate: AppDelegate
    #else
    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    #endif
    @State private var session = Session()

    init() { Language.tellExtensions() }

    #if os(macOS)
    fileprivate static var firstSize: CGSize {
        #if DEBUG
        // For looking at a narrow window, or a wide one: ARUVI_WINDOW=960x700.
        let size = ProcessInfo.processInfo.environment["ARUVI_WINDOW"]?.split(separator: "x").compactMap { Double($0) } ?? []
        if size.count == 2 { return CGSize(width: size[0], height: size[1]) }
        #endif
        return CGSize(width: 1120, height: 760)
    }

    var body: some Scene {
        WindowGroup {
            RootView().environment(session).themed()
        }
        .defaultSize(Self.firstSize)
        .commands { AppCommands() }

        WindowGroup(id: ItemWindow.id, for: String.self) { $id in
            if let store = session.store, let id { ItemWindow(item: id).environment(store).environment(session).themed() }
        }
        .defaultSize(width: 720, height: 760)
        .restorationBehavior(.disabled)
        .commandsRemoved()

        WindowGroup("Add", id: AddWindow.id) {
            if let store = session.store { AddWindow().environment(store).themed() }
        }
        .defaultSize(width: 480, height: 360)
        .restorationBehavior(.disabled)
        .commandsRemoved()

        Settings {
            SettingsWindow().environment(session).themed()
        }
    }
    #else
    var body: some Scene {
        WindowGroup {
            RootView().environment(session).themed()
        }
        .commands { AppCommands() }
    }
    #endif
}

struct RootView: View {
    @Environment(Session.self) private var session

    #if os(macOS)
    var body: some View {
        Group {
            if session.store == nil { page.frame(width: SignInWindow.size.width).frame(minHeight: SignInWindow.size.height) } else { page.frame(minWidth: MainView.leastWidth, minHeight: 420) }
        }
        .background(SignInWindow(isSignedIn: session.store != nil))
    }
    #else
    var body: some View { page }
    #endif

    @ViewBuilder private var page: some View {
        if let store = session.store {
            MainView().environment(store).id(ObjectIdentifier(store))
        } else {
            SignInView()
        }
    }
}

#if os(macOS)
/// Signing in happens in a small window. The library has the size and place it had before.
struct SignInWindow: NSViewRepresentable {
    static let size = CGSize(width: 440, height: 560)
    static let key = "libraryWindow"
    let isSignedIn: Bool

    final class Probe: NSView {
        var isSignedIn: Bool? { didSet { if oldValue != isSignedIn { change(from: oldValue) } } }
        private var isWaiting = false
        override func viewDidMoveToWindow() { change(from: nil) }
        override func setFrameSize(_ size: NSSize) {
            super.setFrameSize(size)
            fitOnceReady()
        }

        private func change(from old: Bool?) {
            guard let window, let isSignedIn else { return }
            if !isSignedIn, old == true, window.frame.width >= MainView.leastWidth { UserDefaults.standard.set(NSStringFromRect(window.frame), forKey: SignInWindow.key) }
            if !isSignedIn || old == false {
                window.titleVisibility = isSignedIn ? .visible : .hidden
                window.titlebarSeparatorStyle = isSignedIn ? .automatic : .none
                window.titlebarAppearsTransparent = !isSignedIn
            }
            isWaiting = !isSignedIn || old == false
            fitOnceReady()
        }

        /// The page has to change first: the one before takes a size that isn't its own straight back. This is as wide as the page.
        private func fitOnceReady() {
            guard isWaiting, let isSignedIn, isSignedIn ? frame.width >= MainView.leastWidth : frame.width == SignInWindow.size.width else { return }
            isWaiting = false
            Task {
                guard let window, isSignedIn == self.isSignedIn, !window.inLiveResize else { return }
                if isSignedIn, let last = UserDefaults.standard.string(forKey: SignInWindow.key).map(NSRectFromString) {
                    window.setFrame(last, display: true, animate: true)
                } else {
                    window.setContentSize(isSignedIn ? AruviApp.firstSize : SignInWindow.size)
                    window.center()
                }
            }
        }
    }
    func makeNSView(context: Context) -> Probe { Probe() }
    func updateNSView(_ probe: Probe, context: Context) { probe.isSignedIn = isSignedIn }
}
#endif
