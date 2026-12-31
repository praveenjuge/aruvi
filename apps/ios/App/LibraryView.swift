import AruviKit
import SwiftUI

enum Layout: String {
    case list, grid
    /// Where someone's choice is kept. Without one it's the grid, everywhere that lists items.
    static let key = "layout"
}

/// The items of one place, as a list or a grid, with a search of it on top.
struct LibraryView: View {
    let place: Place
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @AppStorage(Layout.key) private var layout = Layout.grid
    @AppStorage(RecentSearches.key) private var recent = ""
    @State private var narrowing = Narrowing()
    @State private var sort: ItemSort?
    @State private var text = ""
    /// What's typed, once there's a pause in it.
    @State private var settled = ""
    @State private var isSearching = false
    @State private var isEmptyingTrash = false

    private var typed: String { text.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        // The place stays under what's found in it, so cancelling comes back to where it was scrolled.
        ZStack {
            ItemsView(query: ItemQuery(place: place, narrowing: narrowing, sort: sort), pills: pills) { empty }
                .opacity(typed.isEmpty ? 1 : 0)
                .accessibilityHidden(!typed.isEmpty)
                .allowsHitTesting(typed.isEmpty)
            if !typed.isEmpty {
                ItemsView(query: ItemQuery(place: place, narrowing: narrowing, text: settled.isEmpty ? typed : settled, sort: sort), pills: pills) {
                    ContentUnavailableView { Label("No matches", icon: .search) } description: { Text("Try fewer words or filters.") }
                }
            }
        }
        .navigationTitle(place.title(in: store.folders))
        // With a search field that always shows, a plain large title starts out small.
        .toolbarTitleDisplayMode(navigator.isWide ? .inline : place == .everything ? .inlineLarge : .large)
        .searchable(text: $text, isPresented: $isSearching, placement: .navigationBarDrawer(displayMode: .always), prompt: prompt)
        .searchSuggestions {
            if text.isEmpty {
                SearchSuggestions(recent: RecentSearches(text: recent).all) { text = $0 } go: { place in
                    isSearching = false
                    navigator.go(to: place)
                }
            }
        }
        .textInputAutocapitalization(.never)
        .onSubmit(of: .search) { recent = RecentSearches(text: recent).adding(text) }
        .task(id: typed) {
            if !settled.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            if !Task.isCancelled { settled = typed }
        }
        .onChange(of: navigator.searching, initial: true) {
            guard navigator.searching == place else { return }
            navigator.searching = nil
            isSearching = true
            if let words = navigator.words { (text, navigator.words) = (words, nil) }
        }
        .toolbar { ToolbarItem(placement: .topBarTrailing) { viewMenu } }
        .confirmationDialog("Empty trash?", isPresented: $isEmptyingTrash, titleVisibility: .visible) {
            Button("Empty trash", role: .destructive) { store.make(.emptyTrash) }
        } message: { Text("Everything in it goes for good. This can't be undone.") }
        .onChange(of: place) { (narrowing, text, isSearching) = (Narrowing(), "", false) }
    }

    private var pills: SearchPills { SearchPills(place: place, narrowing: $narrowing) }
    private var prompt: Text { place == .everything ? Text("Search your library") : Text("Search \(place.title(in: store.folders))") }

    private var viewMenu: some View {
        Menu { Group {
            Picker("Layout", selection: $layout) {
                Label("List", icon: .list).tag(Layout.list)
                Label("Grid", icon: .grid).tag(Layout.grid)
            }
            Picker("Sort", selection: $sort) {
                Label("Newest", icon: .newest).tag(ItemSort?.none)
                Label("Oldest", icon: .oldest).tag(ItemSort?.some(.oldest))
                Label("Title", icon: .title).tag(ItemSort?.some(.title))
                Label("Site", icon: .site).tag(ItemSort?.some(.site))
                Label("Recently changed", icon: .pencil).tag(ItemSort?.some(.updated))
            }
            if place == .trash { Button("Empty trash", icon: .trash, role: .destructive) { isEmptyingTrash = true } }
        }.inMenu() } label: {
            Label("View", icon: .sliders)
        }
        .accessibilityIdentifier("view")
    }

    @ViewBuilder private var empty: some View {
        if !narrowing.isEmpty {
            ContentUnavailableView { Label("No matches", icon: .search) }
        } else {
            switch place {
            case .everything: ContentUnavailableView { Label("Nothing saved yet", icon: .everything) } description: { Text("Save a link here, or share one from another app.") } actions: {
                Button("Add") { navigator.tab = .add }.buttonStyle(.borderedProminent).foregroundStyle(Color("OnAccent"))
            }
            case .later: ContentUnavailableView { Label("Nothing to read", icon: .later) } description: { Text("Things you save for later show here.") }
            case .pinned: ContentUnavailableView { Label("Nothing pinned", icon: .pin) } description: { Text("Pin the things you come back to.") }
            case .reminders: ContentUnavailableView { Label("No reminders", icon: .clock) } description: { Text("Set one from an item's details.") }
            case .archive: ContentUnavailableView { Label("Nothing archived", icon: .archive) }
            case .trash: ContentUnavailableView { Label("Trash is empty", icon: .trash) }
            case .folder: ContentUnavailableView { Label("Empty folder", icon: .folder) }
            case .untagged, .unfiled, .broken: ContentUnavailableView { Label("All caught up", icon: .check) }
            case .tag: ContentUnavailableView { Label("No matches", icon: .search) }
            }
        }
    }
}

/// A list of items that loads more as it's scrolled, wherever its query comes from.
struct ItemsView<Empty: View>: View {
    let query: ItemQuery
    let pills: SearchPills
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
            if layout == .grid || items.isEmpty {
                ScrollView {
                    pills
                    if items.isEmpty { nothing(state) } else { grid(items) }
                }
                .background(Color(.systemGroupedBackground))
            } else {
                list(items)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) { StatusBar(isSearching: !query.text.isEmpty) }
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

    private func nothing(_ state: Store.List?) -> some View {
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
        .containerRelativeFrame(.vertical) { height, _ in height * 0.6 }
    }

    private func list(_ items: [Item]) -> some View {
        List(selection: navigator.isWide ? Binding { navigator.selected } set: { navigator.selected = $0 } : nil) {
            pills.listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
            ForEach(items) { item in
                Group {
                    if navigator.isWide {
                        ItemRow(item: item)
                    } else {
                        Button { navigator.open(item) } label: { ItemRow(item: item) }.buttonStyle(.plain)
                    }
                }
                .tag(item.id)
                .listRowBackground(navigator.isWide && navigator.selected == item.id ? nil : Color.clear)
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
        // The pills are white, and need the page to be grey.
        .scrollContentBackground(.hidden)
        .background(Color(.systemGroupedBackground))
    }

    private func grid(_ items: [Item]) -> some View {
        VStack(spacing: 0) {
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
    }

    private var columns: [GridItem] {
        let column = GridItem(.flexible(), spacing: 16, alignment: .top)
        if textSize.isAccessibilitySize { return [column] }
        return navigator.isWide ? [GridItem(.adaptive(minimum: 150, maximum: 280), spacing: 16, alignment: .top)] : [column, column]
    }

    @ViewBuilder private var more: some View {
        if store.lists[query]?.nextOffset != nil { ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden).listRowBackground(Color.clear) }
    }
}

/// Says when the device is offline, and when it's time to sign in again.
private struct StatusBar: View {
    var isSearching = false
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if store.needsSignIn {
            Button { navigator.sheet = .signIn } label: { line("Sign in again to go on", icon: .user) }.buttonStyle(.plain)
        } else if store.isOffline, isSearching {
            line("Offline. Searching what's on this device.", icon: .offline)
        } else if store.isOffline {
            line(store.waitingCount == 0 ? "You're offline" : "Offline. \(store.waitingCount) changes wait to be sent.", icon: .offline)
        } else if !store.failures.isEmpty {
            Button { navigator.tab = .settings } label: { line("\(store.failures.count) saves didn't go through", icon: .info) }.buttonStyle(.plain)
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
