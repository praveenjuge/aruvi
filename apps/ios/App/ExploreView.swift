import AruviKit
import SwiftUI

/// The rest of the library, on iPhone. The sidebar has the same on iPad and Mac.
struct ExploreView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var naming: FolderNaming?
    @State private var moving: Folder?

    var body: some View {
        List {
            Section {
                row(.later)
                row(.pinned)
                NavigationLink(value: Navigator.Route.highlights) { Label("Highlights", icon: .highlighter) }
                row(.reminders)
                NavigationLink(value: Navigator.Route.shuffle) { Label("Shuffle", icon: .shuffle) }
            }
            Section {
                ForEach(store.folders.sorted { $0.itemCount > $1.itemCount }.prefix(5)) { folder in
                    NavigationLink(value: Navigator.Route.place(.folder(folder.id))) { FolderLabel(folder: folder).count(folder.itemCount) }
                        .contextMenu { FolderMenu(folder: folder, naming: $naming, moving: $moving).inMenu() }
                }
                if store.folders.isEmpty { Button("New folder", icon: .folderPlus) { naming = .new(parent: nil) } }
            } header: { header("Folders", all: .folders, id: "all-folders") }
            if !store.tags.isEmpty {
                Section {
                    ForEach(store.tags.sorted { $0.count > $1.count }.prefix(5)) { tag in
                        NavigationLink(value: Navigator.Route.place(.tag(tag.name))) { Label(verbatim: tag.name, icon: .tag).count(tag.count) }
                    }
                } header: { header("Tags", all: .tags, id: "all-tags") }
            }
            Section("To sort out") { ForEach(Place.loose, id: \.self) { row($0) } }
            Section {
                NavigationLink(value: Navigator.Route.activity) { Label("Activity", icon: .activity) }
                row(.archive)
                row(.trash)
            }
        }
        .boxes()
        .navigationTitle("Explore")
        .toolbarTitleDisplayMode(.inlineLarge)
        .refreshable { await store.sync() }
        .task { await store.loadCounts() }
        .folderSheets(naming: $naming, moving: $moving)
    }

    private func row(_ place: Place) -> some View {
        NavigationLink(value: Navigator.Route.place(place)) {
            Label { Text(place.fixedTitle) } icon: { IconImage(place.icon) }.count(store.counts[place] ?? 0)
        }
    }

    private func header(_ title: LocalizedStringKey, all: Navigator.Route, id: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            Button("See All") { navigator.push(all) }.font(.subheadline).accessibilityIdentifier(id)
        }
    }
}

/// Everything someone highlighted, newest first.
struct HighlightsView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var highlights: [HighlightPage.Entry]?
    @State private var next: Int?
    @State private var problem: String?

    var body: some View {
        List(highlights ?? []) { entry in
            Button { navigator.openDetails(entry.highlight.itemId) } label: {
                VStack(alignment: .leading, spacing: 6) {
                    Text(verbatim: entry.highlight.quote).lineLimit(6)
                    if !entry.highlight.note.isEmpty { Text(verbatim: entry.highlight.note).font(.subheadline).foregroundStyle(.secondary) }
                    Text(verbatim: entry.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .onAppear { if entry.id == highlights?.last?.id, let next { Task { await load(from: next) } } }
        }
        .boxes()
        // An empty list is white otherwise.
        .scrollContentBackground(.hidden)
        .background(Color(.systemGroupedBackground))
        .overlay {
            if let problem, highlights == nil {
                ContentUnavailableView { Label("Something went wrong", icon: .offline) } description: { Text(verbatim: problem) } actions: { Button("Try again") { Task { await load() } } }
            } else if highlights == nil {
                ProgressView()
            } else if highlights!.isEmpty {
                ContentUnavailableView { Label("No highlights yet", icon: .highlighter) } description: { Text("Select text while you read to highlight it.") }
            }
        }
        .navigationTitle("Highlights")
        .toolbarTitleDisplayMode(navigator.isWide ? .inline : .large)
        .refreshable { await load() }
        .task { await load() }
    }

    private func load(from offset: Int = 0) async {
        do throws(APIError) {
            let page = try await store.client.highlights(offset: offset)
            let known = offset == 0 ? [] : highlights ?? []
            highlights = known + page.highlights.filter { new in !known.contains { $0.id == new.id } }
            next = page.nextOffset
            problem = nil
        } catch { problem = error.text }
    }
}

/// Brings up old saves one at a time, to keep, read or let go.
struct ShuffleView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var shown: ShuffledItem?
    @State private var problem: String?

    var body: some View {
        List {
            if let shown, let item = shown.items.first {
                Section {
                    Button { navigator.open(item) } label: { ItemCard(item: item) }.buttonStyle(.plain).listRowInsets(EdgeInsets())
                } header: { Text("\(shown.left) old saves to look at").textCase(nil) }
                Section {
                    Button("Keep", icon: .check) { Task { await keep(item) } }
                    Button("Read later", icon: .later) { pass(item, store.toggleLater) }
                    Button("Archive", icon: .archive) { pass(item, store.toggleArchive) }
                    Button("Move to trash", icon: .trash, role: .destructive) { pass(item, store.trash) }
                } footer: { Text("Kept items rest for three months. Everything else can be undone.") }
            }
        }
        .boxes()
        // An empty list is white otherwise.
        .scrollContentBackground(.hidden)
        .background(Color(.systemGroupedBackground))
        .overlay {
            if let problem {
                ContentUnavailableView { Label("Something went wrong", icon: .offline) } description: { Text(verbatim: problem) } actions: { Button("Try again") { Task { await another() } } }
            } else if shown == nil {
                ProgressView()
            } else if shown!.items.isEmpty {
                ContentUnavailableView { Label("All caught up", icon: .shuffle) } description: { Text("Saves older than two weeks come up here, one at a time.") }
            }
        }
        .navigationTitle("Shuffle")
        .toolbarTitleDisplayMode(navigator.isWide ? .inline : .large)
        .toolbar {
            if shown?.items.isEmpty == false { ToolbarItem(placement: .topBarTrailing) { Button("Another", icon: .shuffle) { Task { await another() } } } }
        }
        .task { if shown == nil { await another() } }
    }

    private func another() async {
        do throws(APIError) {
            shown = try await store.client.shuffle()
            problem = nil
        } catch {
            shown = nil
            problem = error.text
        }
    }
    private func keep(_ item: Item) async {
        do throws(APIError) {
            try await store.client.keep(item.id)
            await another()
        } catch { store.toast = .init(text: error.text) }
    }
    private func pass(_ item: Item, _ change: (Item) -> Void) {
        store.know(item)
        change(item)
        Task { await another() }
    }
}
