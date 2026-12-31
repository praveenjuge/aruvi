import AruviKit
import SwiftUI

struct MainView: View {
    @Environment(Store.self) private var store
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.scenePhase) private var phase
    @State private var navigator = Navigator()

    var body: some View {
        @Bindable var navigator = navigator
        Group {
            if width == .regular { WideView() } else { PhoneView() }
        }
        .overlay(alignment: .bottom) { ToastView().padding(.bottom, width == .regular ? 24 : 64) }
        .focusedSceneValue(\.navigator, navigator)
        .focusedSceneValue(\.store, store)
        // It isn't known for a moment at first, and a title that starts small stays small.
        .onChange(of: width, initial: true) { navigator.adapt(isWide: width == .regular) }
        .onOpenURL { navigator.open($0) }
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
            case .signIn: SignInView(again: store.account)
            }
        }
        .sheet(item: $navigator.page) { SafariView(url: $0.url).ignoresSafeArea() }
        // After the sheets, which only get what's given further out than they are.
        .environment(navigator)
        // While the app is in the background the line is closed, and it catches up when it's back.
        .task(id: phase == .background) { if phase != .background { await store.run() } }
        .onChange(of: phase) { if phase == .background { store.keepNow() } }
    }
}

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

private struct WideView: View {
    @Environment(Navigator.self) private var navigator
    @State private var columns = NavigationSplitViewVisibility.all

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            SidebarView().navigationSplitViewColumnWidth(min: 200, ideal: 240, max: 320)
        } content: {
            NavigationStack(path: navigator.path(of: navigator.tab)) {
                Group {
                    switch navigator.tab {
                    case .everything, .explore: RouteView(route: navigator.root)
                    case .add: AddView()
                    case .settings: SettingsView()
                    }
                }
                .routes()
            }
            .navigationSplitViewColumnWidth(min: 320, ideal: 380, max: 520)
        } detail: {
            NavigationStack {
                if let id = navigator.selected {
                    ItemView(id: id).id(id)
                } else {
                    ContentUnavailableView { Label("Pick something to read", icon: .later) }
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
    }
}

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
