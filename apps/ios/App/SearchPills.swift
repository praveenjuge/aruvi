import AruviKit
import SwiftUI

/// What narrows a list, whether someone is looking through it or searching it.
struct Narrowing: Hashable {
    enum Status: String, CaseIterable {
        case later, pinned, highlighted, reminder

        var title: LocalizedStringKey {
            switch self {
            case .later: "Read later"
            case .pinned: "Pinned"
            case .highlighted: "Highlighted"
            case .reminder: "With a reminder"
            }
        }
        var icon: Icon {
            switch self {
            case .later: .later
            case .pinned: .pin
            case .highlighted: .highlighter
            case .reminder: .clock
            }
        }
    }

    var type: ItemType?
    var statuses: Set<Status> = []
    var isEmpty: Bool { type == nil && statuses.isEmpty }
}

/// One row of pills under the search field.
struct SearchPills: View {
    let place: Place
    @Binding var narrowing: Narrowing

    var body: some View {
        ScrollViewReader { scroll in ScrollView(.horizontal) {
            HStack(spacing: 8) {
                pill("All", icon: .everything, isOn: narrowing.isEmpty, id: "all") { narrowing = Narrowing() }
                ForEach(ItemType.known, id: \.self) { type in
                    pill(type.plural, icon: type.icon, isOn: narrowing.type == type, id: type.rawValue) { narrowing.type = narrowing.type == type ? nil : type }
                }
                ForEach(statuses, id: \.self) { status in
                    pill(status.title, icon: status.icon, isOn: narrowing.statuses.contains(status), id: status.rawValue) { narrowing.statuses.formSymmetricDifference([status]) }
                }
            }
            .padding(.horizontal)
        }
        .scrollIndicators(.hidden)
        // Results come with a row of their own, which starts where the chosen pill can be seen.
        .onAppear { if let type = narrowing.type { scroll.scrollTo(type.rawValue) } else if let status = statuses.first(where: narrowing.statuses.contains) { scroll.scrollTo(status.rawValue) } }
        }
        .sensoryFeedback(.selection, trigger: narrowing)
    }

    /// The pages of one status, and what's put away, can't be narrowed by another.
    private var statuses: [Narrowing.Status] {
        switch place {
        case .everything, .folder, .tag, .untagged, .unfiled: Narrowing.Status.allCases
        default: []
        }
    }

    private func pill(_ title: LocalizedStringKey, icon: Icon, isOn: Bool, id: String, _ action: @escaping () -> Void) -> some View {
        Group {
            if isOn {
                Button(action: action) { Label(title, icon: icon).foregroundStyle(Color("OnAccent")) }.buttonStyle(.borderedProminent)
            } else {
                Button(action: action) { Label(title, icon: icon).foregroundStyle(Color.primary) }.buttonStyle(.bordered).tint(.secondary)
            }
        }
        .font(.subheadline)
        .labelStyle(PillLabelStyle())
        .buttonBorderShape(.capsule)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("pill-\(id)")
        // A capsule is lower than a finger needs, so the room above and below it counts too.
        .frame(minHeight: 44)
        .contentShape(.rect)
        .onTapGesture(perform: action)
        .id(id)
    }
}

/// A list would give a label a row's wide column for its icon.
private struct PillLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon
            configuration.title
        }
    }
}

/// The last few searches made on this device.
struct RecentSearches {
    static let key = "recentSearches"
    var text: String
    var all: [String] { text.split(separator: "\n").map(String.init) }

    func adding(_ search: String) -> String {
        let search = search.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !search.isEmpty else { return text }
        return ([search] + all.filter { $0.caseInsensitiveCompare(search) != .orderedSame }).prefix(6).joined(separator: "\n")
    }
}

/// What can be picked before anything is typed.
struct SearchSuggestions: View {
    let recent: [String]
    let pick: (String) -> Void
    let go: (Place) -> Void
    @Environment(Store.self) private var store

    var body: some View {
        if !recent.isEmpty {
            Section("Recent") {
                ForEach(recent, id: \.self) { search in Button { pick(search) } label: { row(search, icon: .clock) } }
            }
        }
        if !store.folders.isEmpty {
            Section("Folders") {
                ForEach(store.folders.sorted { $0.itemCount > $1.itemCount }.prefix(4)) { folder in
                    Button { go(.folder(folder.id)) } label: { FolderLabel(folder: folder).foregroundStyle(Color.primary) }
                }
            }
        }
        if !store.tags.isEmpty {
            Section("Tags") {
                ForEach(store.tags.sorted { $0.count > $1.count }.prefix(4)) { tag in
                    Button { go(.tag(tag.name)) } label: { row(tag.name, icon: .tag) }
                }
            }
        }
    }

    private func row(_ title: String, icon: Icon) -> some View {
        Label { Text(verbatim: title).foregroundStyle(Color.primary) } icon: { IconImage(icon).foregroundStyle(.secondary) }
    }
}
