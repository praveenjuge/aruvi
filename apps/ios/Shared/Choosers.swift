import AruviKit
import SwiftUI

/// Picks a folder to file something in, or makes one.
struct FolderChooser: View {
    let folders: [Folder]
    let selected: String?
    var disabled: Set<String> = []
    var none: LocalizedStringKey = "No folder"
    var make: ((String) -> Void)?
    let pick: (String?) -> Void
    @State private var text = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let typed = text.trimmingCharacters(in: .whitespaces)
        let rows = folders.tree(filing: true).filter { typed.isEmpty || $0.folder.name.localizedCaseInsensitiveContains(typed) }
        List {
            if typed.isEmpty { row(nil, isPicked: selected == nil) { Text(none) } icon: { IconImage(.x).foregroundStyle(.secondary) } }
            ForEach(rows) { row in
                self.row(row.folder.id, isPicked: row.folder.id == selected) { Text(verbatim: row.folder.name) } icon: { IconImage(.folder).foregroundStyle(row.folder.color) }
                    .padding(.leading, typed.isEmpty ? CGFloat(row.depth) * 20 : 0)
                    .disabled(disabled.contains(row.folder.id))
            }
            if let make, !typed.isEmpty, !folders.contains(where: { $0.name.localizedCaseInsensitiveCompare(typed) == .orderedSame }) {
                Button { make(typed); dismiss() } label: { Label("Make “\(typed)”", icon: .folderPlus) }
            }
        }
        .searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: make == nil ? "Find a folder" : "Find or make a folder")
        .boxes()
        .navigationTitle("Folder")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ id: String?, isPicked: Bool, @ViewBuilder title: () -> Text, @ViewBuilder icon: () -> some View) -> some View {
        Button { pick(id); dismiss() } label: {
            HStack {
                Label(title: title, icon: icon).foregroundStyle(.primary)
                Spacer()
                if isPicked { IconImage(.check).foregroundStyle(.tint) }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
    }
}

/// Picks tags, from those there are or new ones.
struct TagChooser: View {
    let known: [String]
    @Binding var tags: [String]
    @State private var text = ""

    private var typed: String { String(text.trimmingCharacters(in: .whitespaces).trimmingPrefix("#").lowercased().prefix(50)) }

    var body: some View {
        let others = known.filter { !tags.contains($0) && (typed.isEmpty || $0.localizedCaseInsensitiveContains(typed)) }
        List {
            if !typed.isEmpty, !known.contains(typed), !tags.contains(typed) {
                Button { add(typed) } label: { Label("Add the tag “\(typed)”", icon: .plus) }
            }
            ForEach(tags, id: \.self) { tag in
                Button { tags.removeAll { $0 == tag } } label: {
                    HStack {
                        Label(verbatim: tag, icon: .tag).foregroundStyle(.primary)
                        Spacer()
                        IconImage(.check).foregroundStyle(.tint)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(.isSelected)
            }
            ForEach(others, id: \.self) { tag in
                Button { add(tag) } label: { Label(verbatim: tag, icon: .tag).foregroundStyle(.primary).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect) }
                    .buttonStyle(.plain)
            }
        }
        .searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "Add tags")
        .onSubmit(of: .search) { if !typed.isEmpty { add(typed) } }
        .textInputAutocapitalization(.never)
        .boxes()
        .navigationTitle("Tags")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func add(_ tag: String) {
        // A comma would make two of it on the way to the server.
        let clean = tag.replacing(",", with: " ")
        if !tags.contains(clean) { tags.append(clean) }
        text = ""
    }
}
