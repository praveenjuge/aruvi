import AruviKit
import SwiftUI

/// Every folder, to open, make, rename, move and delete.
struct FoldersView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var naming: FolderNaming?
    @State private var moving: Folder?
    @State private var text = ""

    var body: some View {
        let rows = store.folders.tree().filter { text.isEmpty || $0.folder.name.localizedCaseInsensitiveContains(text) }
        List {
            ForEach(rows) { row in
                NavigationLink(value: Navigator.Route.place(.folder(row.folder.id))) {
                    HStack {
                        FolderLabel(folder: row.folder)
                        Spacer()
                        Text(row.folder.itemCount, format: .number).foregroundStyle(.secondary)
                    }
                    .padding(.leading, text.isEmpty ? CGFloat(row.depth) * 20 : 0)
                }
                .contextMenu { FolderMenu(folder: row.folder, naming: $naming, moving: $moving).inMenu() }
                .swipeActions {
                    Button("Delete folder", icon: .trash) { store.delete(row.folder) }.tint(.red)
                    Button("Rename", icon: .pencil) { naming = .rename(row.folder) }.tint(Tone.blue.color)
                }
            }
        }
        .overlay {
            if store.folders.isEmpty { ContentUnavailableView { Label("No folders yet", icon: .folders) } description: { Text("Make one to keep things together.") } }
            else if rows.isEmpty { ContentUnavailableView.search(text: text) }
        }
        .searchable(text: $text, prompt: "Find a folder")
        .refreshable { await store.loadFolders() }
        .boxes()
        .navigationTitle("Folders")
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("New folder", icon: .folderPlus) { naming = .new(parent: nil) } } }
        .folderSheets(naming: $naming, moving: $moving)
    }
}

enum FolderNaming: Identifiable, Hashable {
    case new(parent: String?), rename(Folder)
    var id: Self { self }
}

struct FolderMenu: View {
    let folder: Folder
    @Binding var naming: FolderNaming?
    @Binding var moving: Folder?
    @Environment(Store.self) private var store

    var body: some View {
        Button("Rename", icon: .pencil) { naming = .rename(folder) }
        Button("Move", icon: .folders) { moving = folder }
        if !folder.isSmart { Button("New folder inside", icon: .folderPlus) { naming = .new(parent: folder.id) } }
        Button("Delete folder", icon: .trash, role: .destructive) { store.delete(folder) }
    }
}

extension Store {
    func delete(_ folder: Folder) { make(.deleteFolder(id: folder.id), saying: String(localized: "Deleted \(folder.name). Its items stay.")) }
}

extension View {
    func folderSheets(naming: Binding<FolderNaming?>, moving: Binding<Folder?>) -> some View { modifier(FolderSheets(naming: naming, moving: moving)) }
}

private struct FolderSheets: ViewModifier {
    @Binding var naming: FolderNaming?
    @Binding var moving: Folder?
    @Environment(Store.self) private var store
    @State private var name = ""

    func body(content: Content) -> some View {
        content
            .alert(title, isPresented: Binding { naming != nil } set: { if !$0 { naming = nil } }, presenting: naming) { naming in
                TextField("Folder name", text: $name)
                Button("Cancel", role: .cancel) {}
                Button("Save") { save(naming) }
            }
            .onChange(of: naming) { if case .rename(let folder) = naming { name = folder.name } else if naming != nil { name = "" } }
            .sheet(item: $moving) { folder in
                NavigationStack {
                    FolderChooser(folders: store.folders, selected: folder.parentId, disabled: store.folders.inside(folder.id), none: "At the top") { parent in
                        if parent != folder.parentId { store.make(.moveFolder(id: folder.id, parent: parent), saying: String(localized: "Moved \(folder.name)")) }
                    }
                }
            }
    }

    private var title: LocalizedStringKey { if case .rename = naming { "Rename folder" } else { "New folder" } }

    private func save(_ naming: FolderNaming) {
        let name = name.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        switch naming {
        case .new(let parent): store.makeFolder(name, in: parent)
        case .rename(let folder): if name != folder.name { store.make(.renameFolder(id: folder.id, name: name), saying: String(localized: "Renamed to \(name)")) }
        }
    }
}

struct TagsView: View {
    @Environment(Store.self) private var store
    @State private var renaming: TagSummary?
    @State private var name = ""
    @State private var text = ""

    var body: some View {
        let tags = store.tags.filter { text.isEmpty || $0.name.localizedCaseInsensitiveContains(text) }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        List(tags) { tag in
            NavigationLink(value: Navigator.Route.place(.tag(tag.name))) {
                HStack {
                    Label { Text(verbatim: tag.name) } icon: { IconImage(.tag).foregroundStyle(.secondary) }
                    Spacer()
                    Text(tag.count, format: .number).foregroundStyle(.secondary)
                }
            }
            .contextMenu { menu(tag).inMenu() }
            .swipeActions {
                Button("Remove", icon: .trash) { remove(tag) }.tint(.red)
                Button("Rename", icon: .pencil) { rename(tag) }.tint(Tone.blue.color)
            }
        }
        .overlay {
            if store.tags.isEmpty { ContentUnavailableView { Label("No tags yet", icon: .tags) } description: { Text("Tags you or AI add to items show here.") } }
            else if tags.isEmpty { ContentUnavailableView.search(text: text) }
        }
        .searchable(text: $text, prompt: "Find a tag")
        .refreshable { await store.loadTags() }
        .boxes()
        .navigationTitle("Tags")
        .alert("Rename tag", isPresented: Binding { renaming != nil } set: { if !$0 { renaming = nil } }, presenting: renaming) { tag in
            TextField("New name", text: $name).textInputAutocapitalization(.never)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let new = name.trimmingCharacters(in: .whitespaces)
                if !new.isEmpty, new != tag.name { store.make(.renameTag(name: tag.name, to: new), saying: String(localized: "Renamed to \(new)")) }
            }
        } message: { _ in Text("Use the name of another tag to merge the two.") }
    }

    @ViewBuilder private func menu(_ tag: TagSummary) -> some View {
        Button("Rename", icon: .pencil) { rename(tag) }
        Button("Remove from every item", icon: .trash, role: .destructive) { remove(tag) }
    }
    private func rename(_ tag: TagSummary) {
        name = tag.name
        renaming = tag
    }
    private func remove(_ tag: TagSummary) { store.make(.deleteTag(name: tag.name), saying: String(localized: "Removed \(tag.name)")) }
}

/// The library's places, folders and tags, beside it on iPad and Mac.
struct SidebarView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var naming: FolderNaming?
    @State private var moving: Folder?
    @AppStorage("sidebar.folders") private var showsFolders = true
    @AppStorage("sidebar.tags") private var showsTags = true
    @AppStorage("sidebar.loose") private var showsLoose = false

    var body: some View {
        List(selection: shown) {
            Section {
                place(.everything)
                Label("Add", icon: .plus).tag(Spot.tab(.add))
                Label("Settings", icon: .settings).tag(Spot.tab(.settings))
            }
            Section {
                place(.later)
                place(.pinned)
                Label("Highlights", icon: .highlighter).tag(Spot.route(.highlights))
                place(.reminders)
                Label("Shuffle", icon: .shuffle).tag(Spot.route(.shuffle))
            }
            Section("To sort out", isExpanded: $showsLoose) { ForEach(Place.loose, id: \.self) { place($0) } }
            Section {
                Label("Activity", icon: .activity).tag(Spot.route(.activity))
                place(.archive)
                place(.trash)
            }
            Section("Folders", isExpanded: $showsFolders) { folders }
            if !store.tags.isEmpty { Section("Tags", isExpanded: $showsTags) { tags } }
        }
        .listStyle(.sidebar)
        .navigationTitle("Aruvi")
        .folderSheets(naming: $naming, moving: $moving)
    }

    private enum Spot: Hashable { case route(Navigator.Route), tab(Navigator.Tab) }

    private var shown: Binding<Spot?> {
        Binding {
            switch navigator.tab {
            case .everything, .explore: .route(navigator.root)
            default: .tab(navigator.tab)
            }
        } set: {
            switch $0 {
            case .route(let route): navigator.go(to: route)
            case .tab(let tab): navigator.tab = tab
            case nil: break
            }
        }
    }

    private func place(_ place: Place) -> some View {
        Label { Text(place.fixedTitle) } icon: { IconImage(place.icon) }.tag(Spot.route(.place(place)))
    }

    @ViewBuilder private var folders: some View {
        ForEach(store.folders.tree()) { row in
            FolderLabel(folder: row.folder)
                .badge(row.folder.itemCount)
                .padding(.leading, CGFloat(row.depth) * 16)
                .tag(Spot.route(.place(.folder(row.folder.id))))
                .contextMenu { FolderMenu(folder: row.folder, naming: $naming, moving: $moving).inMenu() }
        }
        Button("New folder", icon: .folderPlus) { naming = .new(parent: nil) }.foregroundStyle(.secondary)
    }

    @ViewBuilder private var tags: some View {
        ForEach(store.tags.sorted { $0.count > $1.count }.prefix(40)) { tag in
            Label(verbatim: tag.name, icon: .tag).badge(tag.count).tag(Spot.route(.place(.tag(tag.name))))
        }
        Button("All tags", icon: .tags) { navigator.go(to: .tags) }.foregroundStyle(.secondary)
    }
}
