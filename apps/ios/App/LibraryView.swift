import AruviKit
import SwiftUI

enum Layout: String {
    case list, grid
    /// Where someone's choice is kept. Without one it's the grid, everywhere that lists items.
    static let key = "layout"
}

/// The items of one place, as a list or a grid.
struct LibraryView: View {
    let place: Place
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @AppStorage(Layout.key) private var layout = Layout.grid
    @State private var type: ItemType?
    @State private var sort: ItemSort?
    @State private var isEmptyingTrash = false

    private var query: ItemQuery { ItemQuery(place: place, type: type, sort: sort) }

    var body: some View {
        ItemsView(query: query) { empty }
            .navigationTitle(place.title(in: store.folders))
            .navigationBarTitleDisplayMode(navigator.isWide ? .inline : .large)
            .toolbar {
                if !navigator.isWide { ToolbarItem(placement: .topBarLeading) { PlaceMenu(place: place) } }
                ToolbarItem(placement: .topBarTrailing) { viewMenu }
                if navigator.isWide {
                    ToolbarItem(placement: .topBarTrailing) { Button("Add", icon: .plus) { navigator.sheet = .add(.empty) } }
                }
            }
            .confirmationDialog("Empty trash?", isPresented: $isEmptyingTrash, titleVisibility: .visible) {
                Button("Empty trash", role: .destructive) { store.make(.emptyTrash) }
            } message: { Text("Everything in it goes for good. This can't be undone.") }
            .onChange(of: place) { type = nil }
    }

    private var viewMenu: some View {
        Menu { Group {
            Picker("Layout", selection: $layout) {
                Label("List", icon: .list).tag(Layout.list)
                Label("Grid", icon: .grid).tag(Layout.grid)
            }
            Picker("Type", selection: $type) {
                Text("All").tag(ItemType?.none)
                ForEach(ItemType.known, id: \.self) { Label($0.plural, icon: $0.icon).tag(ItemType?.some($0)) }
            }
            Picker(selection: $sort) {
                Text("Newest").tag(ItemSort?.none)
                Text("Oldest").tag(ItemSort?.some(.oldest))
                Text("Title").tag(ItemSort?.some(.title))
                Text("Site").tag(ItemSort?.some(.site))
                Text("Recently changed").tag(ItemSort?.some(.updated))
            } label: { Text("Sort") }
            .pickerStyle(.menu)
            if place == .trash { Button("Empty trash", icon: .trash, role: .destructive) { isEmptyingTrash = true } }
        }.inMenu() } label: {
            Label("View", icon: .sliders)
        }
        .accessibilityIdentifier("view")
    }

    @ViewBuilder private var empty: some View {
        if type != nil {
            ContentUnavailableView { Label("No matches", icon: .search) }
        } else {
            switch place {
            case .everything: ContentUnavailableView { Label("Nothing saved yet", icon: .everything) } description: { Text("Save a link here, or share one from another app.") } actions: {
                Button("Add") { navigator.sheet = .add(.empty) }.buttonStyle(.borderedProminent).foregroundStyle(Color("OnAccent"))
            }
            case .later: ContentUnavailableView { Label("Nothing to read", icon: .later) } description: { Text("Things you save for later show here.") }
            case .pinned: ContentUnavailableView { Label("Nothing pinned", icon: .pin) } description: { Text("Pin the things you come back to.") }
            case .archive: ContentUnavailableView { Label("Nothing archived", icon: .archive) }
            case .trash: ContentUnavailableView { Label("Trash is empty", icon: .trash) }
            case .folder: ContentUnavailableView { Label("Empty folder", icon: .folder) }
            case .tag, .search: ContentUnavailableView { Label("No matches", icon: .search) }
            }
        }
    }
}

/// Everywhere else in the library, from the top of it.
private struct PlaceMenu: View {
    let place: Place
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Menu { Group {
            Section {
                ForEach(Place.main + [.trash], id: \.self) { other in
                    Toggle(isOn: Binding { place == other } set: { _ in navigator.go(to: other) }) {
                        Label { Text(other.fixedTitle) } icon: { IconImage(other.icon) }
                    }
                }
            }
            Section {
                Button("Folders", icon: .folders) { navigator.path.append(.folders) }
                Button("Tags", icon: .tags) { navigator.path.append(.tags) }
            }
            Section { Button("Settings", icon: .settings) { navigator.sheet = .settings } }
        }.inMenu() } label: {
            Label("Browse", icon: .panel)
        }
        .accessibilityIdentifier("places")
    }
}

/// A list of items that loads more as it's scrolled, wherever its query comes from.
struct ItemsView<Empty: View>: View {
    let query: ItemQuery
    @ViewBuilder let empty: () -> Empty
    @AppStorage(Layout.key) private var layout = Layout.grid
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var filing: ItemMenu.Filing?

    var body: some View {
        @Bindable var store = store
        @Bindable var navigator = navigator
        let items = store.items(in: query)
        let state = store.lists[query]
        Group {
            if items.isEmpty {
                ScrollView {
                    Group {
                        if state == nil || state!.isLoading && !state!.isFresh {
                            ProgressView()
                        } else if let problem = state?.problem {
                            ContentUnavailableView {
                                Label(store.isOffline ? "You're offline" : "Something went wrong", icon: .offline)
                            } description: { Text(verbatim: problem) } actions: { Button("Try again") { Task { await store.sync() } } }
                        } else {
                            empty()
                        }
                    }
                    .containerRelativeFrame([.horizontal, .vertical])
                }
            } else if layout == .grid {
                grid(items)
            } else {
                list(items)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) { StatusBar() }
        .refreshable { await store.sync() }
        .task(id: query) {
            await store.show(query)
            do { try await Task.sleep(for: .seconds(86_400 * 365)) } catch {}
            store.hide(query)
        }
        .filing($filing)
        .confirmationDialog("Delete forever?", isPresented: Binding { store.confirming != nil } set: { if !$0 { store.confirming = nil } }, titleVisibility: .visible, presenting: store.confirming) { item in
            Button("Delete forever", role: .destructive) { store.make(.deleteForever(ids: [item.id])) }
        } message: { _ in Text("This can't be undone.") }
    }

    private func list(_ items: [Item]) -> some View {
        List(selection: navigator.isWide ? Binding { navigator.selected } set: { navigator.selected = $0 } : nil) {
            ForEach(items) { item in
                Group {
                    if navigator.isWide {
                        ItemRow(item: item)
                    } else {
                        Button { navigator.open(item) } label: { ItemRow(item: item) }.buttonStyle(.plain)
                    }
                }
                .tag(item.id)
                .accessibilityIdentifier("item")
                .contextMenu { ItemMenu(item: item, filing: $filing).inMenu() } preview: { ItemPreview(item: item).environment(store) }
                .swipeActions(edge: .leading) {
                    if item.state != .trashed {
                        Button(item.readLaterAt == nil ? "Read later" : "Mark read", icon: item.readLaterAt == nil ? .later : .read) { store.toggleLater(item) }.tint(.accentColor)
                        Button(item.pinnedAt == nil ? "Pin" : "Unpin", icon: item.pinnedAt == nil ? .pin : .unpin) { store.togglePin(item) }.tint(Tone.amber.color)
                    }
                }
                .swipeActions(edge: .trailing) {
                    if item.state == .trashed {
                        Button("Restore", icon: .restore) { store.restore(item) }.tint(.accentColor)
                    } else {
                        Button("Archive", icon: item.state == .archived ? .unarchive : .archive) { store.toggleArchive(item) }.tint(Tone.violet.color)
                        Button("Trash", icon: .trash) { store.trash(item) }.tint(.red)
                    }
                }
                .onAppear { if item.id == items.last?.id { Task { await store.loadMore(query) } } }
            }
            more
        }
        .listStyle(.plain)
    }

    private func grid(_ items: [Item]) -> some View {
        ScrollView {
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(items) { item in
                    Button { if navigator.isWide { navigator.selected = item.id } else { navigator.open(item) } } label: { ItemCard(item: item, isSelected: navigator.isWide && navigator.selected == item.id) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("item")
                        .contextMenu { ItemMenu(item: item, filing: $filing).inMenu() } preview: { ItemPreview(item: item).environment(store) }
                        .onAppear { if item.id == items.last?.id { Task { await store.loadMore(query) } } }
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
            more
        }
        .background(Color(.systemGroupedBackground))
    }

    private var columns: [GridItem] {
        let column = GridItem(.flexible(), spacing: 16, alignment: .top)
        if textSize.isAccessibilitySize { return [column] }
        return navigator.isWide ? [GridItem(.adaptive(minimum: 150, maximum: 280), spacing: 16, alignment: .top)] : [column, column]
    }

    @ViewBuilder private var more: some View {
        if store.lists[query]?.nextOffset != nil { ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden) }
    }
}

/// Says when the device is offline, and when it's time to sign in again.
private struct StatusBar: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if store.needsSignIn {
            Button { navigator.sheet = .signIn } label: { line("Sign in again to go on", icon: .user) }.buttonStyle(.plain)
        } else if store.isOffline {
            line(store.waitingCount == 0 ? "You're offline" : "Offline. \(store.waitingCount) changes wait to be sent.", icon: .offline)
        } else if !store.failures.isEmpty {
            Button { navigator.sheet = .settings } label: { line("\(store.failures.count) saves didn't go through", icon: .info) }.buttonStyle(.plain)
        }
    }

    private func line(_ text: LocalizedStringKey, icon: SymbolIcon) -> some View {
        Label(text, icon: icon)
            .font(.footnote.weight(.medium))
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .glassEffect(.regular, in: .capsule)
            .padding(.vertical, 6)
            .accessibilityIdentifier("status")
    }
}
