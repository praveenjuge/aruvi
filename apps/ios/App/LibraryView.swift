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
                .opacity(isCovered ? 0 : 1)
                .accessibilityHidden(isCovered)
                .allowsHitTesting(!isCovered)
            if !typed.isEmpty {
                ItemsView(query: ItemQuery(place: place, narrowing: narrowing, text: settled.isEmpty ? typed : settled, sort: sort), pills: pills) {
                    ContentUnavailableView { Label("No matches", icon: .search) } description: { Text("Try fewer words or filters.") }
                }
            }
            #if !os(macOS)
            // The system's own list of these is white, where every other page is grey.
            if isSuggesting { List { suggestions }.scrollDismissesKeyboard(.immediately) }
            #endif
        }
        .navigationTitle(place.title(in: store.folders))
        // With a search field that always shows, a plain large title starts out small.
        .pageTitle(navigator.isWide ? .small : place == .everything ? .inlineLarge : .large)
        #if !os(macOS)
        .searchField(text: $text, isPresented: $isSearching, prompt: prompt)
        .searchSuggestions { if navigator.isWide { suggestions } }
        #endif
        .exactWords()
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
        #if !os(macOS)
        .toolbar { ToolbarItem(placement: .primaryAction) { viewMenu } }
        #endif
        .confirmationDialog("Empty trash?", isPresented: $isEmptyingTrash, titleVisibility: .visible) {
            Button("Empty trash", role: .destructive) { store.make(.emptyTrash) }
        } message: { Text("Everything in it goes for good. This can't be undone.") }
        .onChange(of: place) { (narrowing, text, isSearching) = (Narrowing(), "", false) }
    }

    private var isSuggesting: Bool {
        #if os(macOS)
        false
        #else
        isSearching && text.isEmpty && !navigator.isWide && !(recent.isEmpty && store.folders.isEmpty && store.tags.isEmpty)
        #endif
    }
    private var isCovered: Bool { !typed.isEmpty || isSuggesting }

    @ViewBuilder private var suggestions: some View {
        if text.isEmpty {
            SearchSuggestions(recent: RecentSearches(text: recent).all) { text = $0 } go: { place in
                isSearching = false
                navigator.go(to: place)
            }
        }
    }

    #if os(macOS)
    /// The end of the toolbar, where a Mac puts a search, is above an open item. This one stays with what it searches.
    private var bar: some View {
        HStack(spacing: 8) {
            SearchBar(text: $text, isFocused: $isSearching, prompt: prompt, suggestions: suggestions)
            viewMenu.labelStyle(.iconOnly).menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
                .frame(width: 30, height: 30).background(Color.card, in: .circle)
        }
        .padding(.horizontal)
        .padding(.top, 10)
    }
    #endif

    private var pills: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            bar
            #endif
            SearchPills(place: place, narrowing: $narrowing)
        }
        // However wide it would like to be, it doesn't decide how narrow the list can get.
        .frame(minWidth: 0, maxWidth: .infinity)
    }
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
                Button("Add") { navigator.add() }.buttonStyle(.borderedProminent).foregroundStyle(Color("OnAccent"))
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
struct ItemsView<Pills: View, Empty: View>: View {
    let query: ItemQuery
    let pills: Pills
    @ViewBuilder let empty: () -> Empty
    @AppStorage(Layout.key) private var layout = Layout.grid
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var filing: ItemMenu.Filing?
    @State private var width: CGFloat = 0
    @FocusState private var isFocused: Bool
    #if os(macOS)
    @Environment(\.openWindow) private var openWindow
    #endif

    var body: some View {
        @Bindable var store = store
        @Bindable var navigator = navigator
        let items = store.items(in: query)
        let state = store.lists[query]
        Group {
            if layout == .grid || items.isEmpty {
                ScrollViewReader { scroll in
                    ScrollView {
                        pills
                        if items.isEmpty { nothing(state) } else { grid(items) }
                    }
                    // Clicking beside the items closes the one that's open.
                    .background { Color.page.ignoresSafeArea().onTapGesture { navigator.selected = nil } }
                    .scrollEdgeEffectStyle(.soft, for: .top)
                    .focusable(navigator.isWide)
                    .focusEffectDisabled()
                    .focused($isFocused)
                    .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow]) { step($0.key, in: items, scroll) }
                    .onChange(of: navigator.selected) {
                        guard let id = navigator.selected else { return }
                        isFocused = true
                        // The column takes some of the room, so what was picked may have moved.
                        withAnimation { scroll.scrollTo(id) }
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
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
        List(selection: navigator.isWide ? Binding { navigator.selected } set: { if let id = $0 { navigator.openDetails(id) } else { navigator.selected = nil } } : nil) {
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
                .carried(item.id, if: navigator.isWide)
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
        .background(Color.page)
    }

    private func grid(_ items: [Item]) -> some View {
        VStack(spacing: 0) {
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(items) { item in
                    Button { if navigator.isWide { navigator.pick(item.id) } else { navigator.open(item) } } label: { ItemCard(item: item, isSelected: navigator.isWide && navigator.selected == item.id) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("item")
                        .accessibilityAddTraits(navigator.selected == item.id ? .isSelected : [])
                        #if os(macOS)
                        .simultaneousGesture(TapGesture(count: 2).onEnded { openWindow(id: ItemWindow.id, value: item.id) })
                        #endif
                        .contextMenu { ItemMenu(item: item, filing: $filing).inMenu() } preview: { ItemPreview(item: item).environment(store) }
                        .carried(item.id, if: navigator.isWide)
                        .onAppear { if item.id == items.last?.id { Task { await store.loadMore(query) } } }
                }
            }
            .padding(.horizontal)
            #if os(macOS)
            .padding(.bottom, 16)
            #else
            .padding(.vertical, 8)
            #endif
            more
        }
    }

    private var columns: [GridItem] {
        let column = GridItem(.flexible(), spacing: 16, alignment: .top)
        if textSize.isAccessibilitySize { return [column] }
        return Array(repeating: column, count: navigator.isWide ? wideColumns : 2)
    }

    /// As many as fit. Beside an open item that may be one.
    private var wideColumns: Int { max(1, Int((width - 16) / 166)) }

    /// Goes to the item beside, above or below the one that's open.
    private func step(_ key: KeyEquivalent, in items: [Item], _ scroll: ScrollViewProxy) -> KeyPress.Result {
        let by = switch key {
        case .leftArrow: -1
        case .rightArrow: 1
        case .upArrow: -wideColumns
        default: wideColumns
        }
        let at = items.firstIndex { $0.id == navigator.selected }
        guard let next = at.map({ $0 + by }) ?? items.indices.first, items.indices.contains(next) else { return .ignored }
        navigator.openDetails(items[next].id)
        withAnimation { scroll.scrollTo(items[next].id) }
        return .handled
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
            Button { navigator.settings() } label: { line("\(store.failures.count) saves didn't go through", icon: .info) }.buttonStyle(.plain)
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
