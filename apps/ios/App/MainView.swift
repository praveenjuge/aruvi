import AruviKit
import SwiftUI

struct MainView: View {
    #if os(macOS)
    static let leastWidth: CGFloat = 620
    #endif
    @Environment(Store.self) private var store
    #if os(macOS)
    private let isWide = true
    @Environment(\.openSettings) private var openSettings
    @Environment(\.openWindow) private var openWindow
    #else
    @Environment(\.horizontalSizeClass) private var width
    private var isWide: Bool { width == .regular }
    #endif
    @Environment(\.scenePhase) private var phase
    @State private var navigator = Navigator()

    var body: some View {
        @Bindable var navigator = navigator
        Group {
            #if os(macOS)
            WideView()
            #else
            if isWide { WideView() } else { PhoneView() }
            #endif
        }
        .overlay(alignment: .bottom) { ToastView().padding(.bottom, isWide ? 24 : 64) }
        .focusedSceneValue(\.navigator, navigator)
        .focusedSceneValue(\.store, store)
        .onChange(of: phase, initial: true) { if phase == .active { Front.shared.came(navigator, store) } }
        .onDisappear { Front.shared.went(navigator) }
        // It isn't known for a moment at first, and a title that starts small stays small.
        .onChange(of: isWide, initial: true) { navigator.adapt(isWide: isWide) }
        #if os(macOS)
        .onAppear { AddWindow.open = { openWindow(id: AddWindow.id) } }
        .onChange(of: navigator.wantsSettings) {
            guard navigator.wantsSettings else { return }
            navigator.wantsSettings = false
            openSettings()
        }
        #endif
        .onOpenURL { navigator.open($0) }
        #if os(macOS)
        // A link goes to the window that's there, not to one more.
        .handlesExternalEvents(preferring: ["*"], allowing: ["*"])
        #endif
        .onChange(of: Doorway.shared.url, initial: true) {
            guard let url = Doorway.shared.url else { return }
            Doorway.shared.url = nil
            navigator.open(url)
        }
        .environment(\.openURL, OpenURLAction { url in
            if url.scheme == ReaderText.itemScheme {
                navigator.open(url)
                return .handled
            }
            guard let page = webAddress(url.absoluteString) else { return .systemAction }
            navigator.visit(page)
            return .handled
        })
        .sheet(item: $navigator.sheet) { sheet in
            switch sheet {
            case .signIn: SignInView(again: store.account).sheetSize()
            #if os(macOS)
            case .add: EmptyView()
            #else
            case .add: NavigationStack { AddView() }.environment(navigator)
            #endif
            }
        }
        #if !os(macOS)
        .sheet(item: $navigator.page) { SafariView(url: $0.url).ignoresSafeArea() }
        #endif
        // After the sheets, which only get what's given further out than they are.
        .environment(navigator)
        // While the app is in the background the line is closed, and it catches up when it's back.
        .task(id: phase == .background) { if phase != .background { await store.run() } }
        .onChange(of: phase) { if phase == .background { store.keepNow() } }
    }
}

#if !os(macOS)
private struct PhoneView: View {
    @Environment(Navigator.self) private var navigator

    var body: some View {
        @Bindable var navigator = navigator
        TabView(selection: $navigator.tab) {
            Tab(value: Navigator.Tab.everything) { page(.everything) { LibraryView(place: .everything) } } label: { Label("Everything", icon: .everything) }
            Tab(value: Navigator.Tab.explore) { page(.explore) { ExploreView() } } label: { Label("Explore", icon: .explore) }
            Tab(value: Navigator.Tab.add) { page(.add) { AddView() } } label: { Label("Add", icon: .plus) }
            Tab(value: Navigator.Tab.settings) { page(.settings) { SettingsView() } } label: { Label("Settings", icon: .settings) }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
    }

    private func page(_ tab: Navigator.Tab, @ViewBuilder _ content: () -> some View) -> some View {
        NavigationStack(path: navigator.path(of: tab)) { content().routes() }
    }
}
#endif

/// The sidebar and what's picked in it. An item opens in a column of its own on the right, which is only there while one is.
private struct WideView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var columns = NavigationSplitViewVisibility.automatic
    /// How wide it is right of the sidebar, for the list and an open item together.
    @State private var room: CGFloat = 0
    #if os(macOS)
    @State private var frame: NSWindow?
    #else
    @State private var whole: CGFloat = 0
    @State private var list: CGFloat = 0
    @State private var sidebar: CGFloat = 0
    #endif

    /// On a Mac the end of the toolbar is above an open item, and is left to that item's buttons.
    private static var addPlace: ToolbarItemPlacement {
        #if os(macOS)
        .navigation
        #else
        .primaryAction
        #endif
    }
    /// The most an open item can take before the list gets too narrow.
    private var spare: CGFloat { max(Navigator.readerWidth.least, room - Navigator.listWidth) }

    var body: some View {
        @Bindable var navigator = navigator
        NavigationSplitView(columnVisibility: $columns) {
            SidebarView().navigationSplitViewColumnWidth(min: 180, ideal: 220, max: 340)
        } detail: {
            NavigationStack(path: navigator.path(of: navigator.tab)) {
                Group { if navigator.tab == .settings { SettingsView() } else { RouteView(route: navigator.root) } }
                    .routes()
                    .toolbar {
                        if navigator.tab != .settings {
                            ToolbarItem(placement: Self.addPlace) { Button("Add", icon: .plus) { navigator.add() }.accessibilityIdentifier("add") }
                        }
                    }
            }
            #if os(macOS)
            // Around the split view, macOS 26 counts this column's width twice, which pushes the sidebar out of the window or crashes.
            .inspector(isPresented: $navigator.isReading) { reader }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: {
                room = $0
                navigator.adapt(room: $0)
            }
            #else
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { list = $0 }
            #endif
        }
        .navigationSplitViewStyle(.balanced)
        #if !os(macOS)
        // Around the split view, so the list and the item each have a bar of their own.
        .inspector(isPresented: $navigator.isReading) { reader }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { whole = $0 }
        .onChange(of: [whole, list], initial: true) { measure() }
        #endif
        #if os(macOS)
        .background(WindowReader { frame = $0 })
        .onAppear {
            navigator.makeRoom = {
                guard let frame, let screen = frame.screen?.visibleFrame, !frame.styleMask.contains(.fullScreen) else { return }
                let needed = (frame.frame.width - room + Navigator.listWidth + Navigator.readerWidth.first).rounded(.up)
                guard needed <= screen.width else { return }
                var place = frame.frame
                place.size.width = needed
                place.origin.x = min(place.origin.x, screen.maxX - needed)
                frame.setFrame(place, display: true, animate: true)
                navigator.adapt(room: Navigator.listWidth + Navigator.readerWidth.first)
            }
        }
        #endif
        .onChange(of: isGone) { if isGone { navigator.selected = nil } }
    }

    private var reader: some View {
        Group {
            if let id = navigator.selected {
                #if os(macOS)
                ItemView(id: id).id(id)
                #else
                NavigationStack { ItemView(id: id).id(id) }
                    // In the dark both sides are black.
                    .overlay(alignment: .leading) { Rectangle().fill(.separator).frame(width: 1).ignoresSafeArea() }
                #endif
            }
        }
        .inspectorColumnWidth(min: Navigator.readerWidth.least, ideal: min(Navigator.readerWidth.first, spare), max: spare)
    }

    #if !os(macOS)
    /// The list's width says how wide the sidebar is, but only while no item takes some of it.
    private func measure() {
        guard whole > 0, list > 0 else { return }
        if navigator.selected == nil { sidebar = max(0, whole - list) }
        room = whole - (columns == .detailOnly ? 0 : sidebar)
        navigator.adapt(room: room)
    }
    #endif

    /// Whether what's open was put away, and isn't in the list beside it any more.
    private var isGone: Bool {
        guard let id = navigator.selected, let state = store.items[store.current(id)]?.state, case .place(let place) = navigator.root else { return false }
        return state == .trashed && place != .trash || state == .archived && [.everything, .later, .pinned].contains(place)
    }
}

#if os(macOS)
private struct WindowReader: NSViewRepresentable {
    let found: (NSWindow?) -> Void

    final class Probe: NSView {
        var found: ((NSWindow?) -> Void)?
        override func viewDidMoveToWindow() { found?(window) }
    }
    func makeNSView(context: Context) -> Probe {
        let probe = Probe()
        probe.found = { window in Task { found(window) } }
        return probe
    }
    func updateNSView(_ probe: Probe, context: Context) {}
}

/// One item in a window of its own.
struct ItemWindow: View {
    static let id = "item"
    let item: String
    @State private var navigator = Navigator()

    var body: some View {
        NavigationStack { ItemView(id: item) }.frame(minWidth: 380, minHeight: 320).environment(navigator)
    }
}

struct SettingsWindow: View {
    @Environment(Session.self) private var session
    @State private var navigator = Navigator()

    var body: some View {
        Group {
            if let store = session.store {
                NavigationStack { SettingsView().routes() }.environment(store).environment(navigator)
            } else {
                ContentUnavailableView { Label("Sign in to continue.", icon: .user) }
            }
        }
        .frame(width: 520, height: 560)
    }
}
#endif

private extension View {
    func routes() -> some View { navigationDestination(for: Navigator.Route.self) { RouteView(route: $0) } }
}

private struct RouteView: View {
    let route: Navigator.Route

    var body: some View {
        switch route {
        case .item(let id): ItemView(id: id)
        case .folders: FoldersView()
        case .tags: TagsView()
        case .highlights: HighlightsView()
        case .shuffle: ShuffleView()
        case .activity: ActivityView()
        case .devices: DevicesView()
        case .storage: StorageView()
        case .place(let place): LibraryView(place: place)
        }
    }
}

/// Says what just happened, and takes it back. A finger on it holds it, and a swipe down puts it away.
private struct ToastView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @GestureState private var pull: CGFloat?

    var body: some View {
        ZStack {
            if let toast = store.toast {
                HStack(spacing: 16) {
                    Text(verbatim: toast.text).lineLimit(2)
                    if let undo = toast.undo { button("Undo", id: "undo", undo) }
                    if let made = toast.made { button("Open", id: "open") { navigator.openDetails(store.current(made)) } }
                }
                .font(.subheadline)
                .padding(.horizontal, 20)
                .padding(.vertical, 2)
                .frame(minHeight: 44)
                .glassEffect(.regular.interactive(), in: .capsule)
                .padding(.horizontal, 16)
                .offset(y: max(0, pull ?? 0))
                .simultaneousGesture(
                    DragGesture(minimumDistance: 0)
                        .updating($pull) { drag, pull, _ in pull = drag.translation.height }
                        .onEnded { if $0.translation.height > 24 { store.toast = nil } }
                )
                .accessibilityAction(.escape) { store.toast = nil }
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                .id(toast.id)
            }
        }
        .animation(.snappy, value: store.toast?.id)
        .sensoryFeedback(.success, trigger: store.toast?.id) { $1 != nil }
        .onChange(of: store.toast?.id) { if let toast = store.toast { AccessibilityNotification.Announcement(toast.text).post() } }
        .onChange(of: pull != nil) { if pull != nil { store.toastTime.hold() } else { store.toastTime.letGo() } }
        // One with Undo stays its time wherever someone goes.
        .onChange(of: navigator.spot) { if store.toast?.hasButton == false { store.toast = nil } }
    }

    private func button(_ title: LocalizedStringKey, id: String, _ action: @escaping () -> Void) -> some View {
        Button(title) {
            store.toast = nil
            action()
        }
        .fontWeight(.semibold)
        .buttonStyle(.plain)
        .foregroundStyle(.tint)
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(.rect)
        .accessibilityIdentifier(id)
    }
}
