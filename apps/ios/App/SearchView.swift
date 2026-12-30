import AruviKit
import SwiftUI

/// Search with the filters the server understands, as tokens in the field.
struct SearchView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var text = ""
    @State private var tokens: [Filter] = []
    @State private var settled = ""

    struct Filter: Identifiable, Hashable {
        var words: String
        var title: String
        var icon: Icon
        var color: Color?
        var id: String { words }
    }

    private var query: String { (tokens.map(\.words) + [text.trimmingCharacters(in: .whitespaces)]).filter { !$0.isEmpty }.joined(separator: " ") }

    var body: some View {
        Group {
            if query.isEmpty {
                List {
                    section("Type", ItemType.known.map { Filter(words: "type:\($0.rawValue)", title: name($0), icon: $0.icon, color: $0.color) })
                    section("Status", states)
                    section("Folders", folders)
                    section("Tags", tags)
                }
                .listStyle(.insetGrouped)
            } else {
                VStack(spacing: 0) {
                    if !suggestions.isEmpty { chips }
                    ItemsView(query: ItemQuery(place: .search(settled.isEmpty ? query : settled))) { ContentUnavailableView.search }
                }
            }
        }
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(navigator.isWide ? .inline : .large)
        .searchable(text: $text, tokens: $tokens, placement: navigator.isWide ? .navigationBarDrawer(displayMode: .always) : .automatic, prompt: "Search your library") { token in
            Label(verbatim: token.title, icon: token.icon)
        }
        .textInputAutocapitalization(.never)
        .task(id: query) {
            // Wait for a pause in the typing before asking.
            if !settled.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            if !Task.isCancelled { settled = query }
        }
    }

    private var states: [Filter] {
        [
            Filter(words: "is:later", title: String(localized: "Read later"), icon: .later),
            Filter(words: "is:pinned", title: String(localized: "Pinned"), icon: .pin),
            Filter(words: "is:highlighted", title: String(localized: "Highlighted"), icon: .highlighter),
            Filter(words: "is:reminder", title: String(localized: "With a reminder"), icon: .clock),
            Filter(words: "is:archived", title: String(localized: "Archived"), icon: .archive),
            Filter(words: "is:untagged", title: String(localized: "Untagged"), icon: .tag),
            Filter(words: "is:unfiled", title: String(localized: "Not in a folder"), icon: .folder),
            Filter(words: "is:broken", title: String(localized: "Broken links"), icon: .link)
        ]
    }
    private var folders: [Filter] {
        store.folders.filter { !$0.isSmart }.map { Filter(words: filter("folder", store.folders.path(of: $0.id).replacing(" / ", with: "/")), title: $0.name, icon: .folder, color: $0.color) }
    }
    private var tags: [Filter] {
        store.tags.sorted { $0.count > $1.count }.prefix(30).map { Filter(words: filter("tag", $0.name), title: $0.name, icon: .tag) }
    }

    private func name(_ type: ItemType) -> String {
        switch type {
        case .link: String(localized: "Links")
        case .image: String(localized: "Images")
        case .pdf: String(localized: "PDFs")
        case .note, .other: String(localized: "Notes")
        }
    }

    /// The filters whose name someone is typing.
    private var suggestions: [Filter] {
        let typed = text.trimmingCharacters(in: .whitespaces)
        guard typed.count >= 2 else { return [] }
        let all = ItemType.known.map { Filter(words: "type:\($0.rawValue)", title: name($0), icon: $0.icon, color: $0.color) } + states + folders + tags
        return Array(all.filter { $0.title.localizedCaseInsensitiveContains(typed) && !tokens.contains($0) }.prefix(6))
    }

    private var chips: some View {
        ScrollView(.horizontal) {
            HStack {
                ForEach(suggestions) { filter in
                    Button { use(filter) } label: { Label(verbatim: filter.title, icon: filter.icon) }.buttonStyle(.bordered).buttonBorderShape(.capsule)
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
        }
        .scrollIndicators(.hidden)
    }

    @ViewBuilder private func section(_ title: LocalizedStringKey, _ filters: [Filter]) -> some View {
        if !filters.isEmpty {
            Section(title) {
                ForEach(filters) { filter in
                    Button { use(filter) } label: {
                        Label { Text(verbatim: filter.title).foregroundStyle(Color.primary) } icon: { IconImage(filter.icon).foregroundStyle(filter.color ?? .accentColor) }
                    }
                }
            }
        }
    }

    private func use(_ filter: Filter) {
        tokens.append(filter)
        text = ""
    }
}
