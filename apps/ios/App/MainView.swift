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
            if width == .compact { PhoneView() } else { WideView() }
        }
        .overlay(alignment: .bottom) { ToastView().padding(.bottom, width == .compact ? 64 : 24) }
        .focusedSceneValue(\.navigator, navigator)
        .focusedSceneValue(\.store, store)
        .onChange(of: width, initial: true) { navigator.isWide = width != .compact }
        .onOpenURL { navigator.open($0) }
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
            case .add(let start): AddView(start: start)
            case .settings: SettingsView()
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
        TabView(selection: Binding { navigator.tab } set: { tab in
            // Add isn't a place to be, so it opens over the one you're in.
            if tab == .add { navigator.sheet = .add(.empty) } else { navigator.tab = tab }
        }) {
            Tab(value: Navigator.Tab.library) {
                NavigationStack(path: $navigator.path) {
                    LibraryView(place: navigator.place ?? .everything).routes()
                }
            } label: { Label("Everything", icon: .everything) }
            Tab(value: Navigator.Tab.add) { Color.clear } label: { Label("Add", icon: .plus) }
            Tab(value: Navigator.Tab.search, role: .search) {
                NavigationStack(path: $navigator.searchPath) { SearchView().routes() }
            } label: { Label("Search", icon: .search) }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
    }
}

private struct WideView: View {
    @Environment(Navigator.self) private var navigator
    @State private var columns = NavigationSplitViewVisibility.all

    var body: some View {
        @Bindable var navigator = navigator
        NavigationSplitView(columnVisibility: $columns) {
            SidebarView().navigationSplitViewColumnWidth(min: 200, ideal: 240, max: 320)
        } content: {
            NavigationStack(path: $navigator.path) {
                Group {
                    if navigator.tab == .search { SearchView() } else { LibraryView(place: navigator.place ?? .everything) }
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
    func routes() -> some View {
        navigationDestination(for: Navigator.Route.self) { route in
            switch route {
            case .item(let id): ItemView(id: id)
            case .folders: FoldersView()
            case .tags: TagsView()
            case .place(let place): LibraryView(place: place)
            }
        }
    }
}

/// Says what just happened, and takes it back.
private struct ToastView: View {
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if let toast = store.toast {
                HStack(spacing: 16) {
                    Text(verbatim: toast.text).lineLimit(2)
                    if let undo = toast.undo {
                        Button("Undo") {
                            store.toast = nil
                            undo()
                        }
                        .fontWeight(.semibold)
                        .buttonStyle(.plain)
                        .foregroundStyle(.tint)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(.rect)
                        .accessibilityIdentifier("undo")
                    }
                }
                .font(.subheadline)
                .padding(.horizontal, 20)
                .padding(.vertical, 2)
                .frame(minHeight: 44)
                .glassEffect(.regular.interactive(), in: .capsule)
                .padding(.horizontal, 16)
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                .id(toast.id)
                .task {
                    AccessibilityNotification.Announcement(toast.text).post()
                    // VoiceOver needs longer to get to Undo.
                    try? await Task.sleep(for: .seconds(UIAccessibility.isVoiceOverRunning ? 15 : 5))
                    if !Task.isCancelled, store.toast?.id == toast.id { store.toast = nil }
                }
            }
        }
        .animation(.snappy, value: store.toast?.id)
        .sensoryFeedback(.success, trigger: store.toast?.id) { $1 != nil }
    }
}
