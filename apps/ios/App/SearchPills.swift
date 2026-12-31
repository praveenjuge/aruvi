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
    #if os(macOS)
    /// A window behind others loses its colours, and white words with them.
    @Environment(\.appearsActive) private var isActive
    #endif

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
            #if os(macOS)
            .padding(.vertical, 10)
            #endif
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
            #if os(macOS)
            Button(action: action) { Label(title, icon: icon) }.buttonStyle(MacPill(isOn: isOn && isActive, isQuiet: isOn && !isActive))
            #else
            Button(action: action) { Label(title, icon: icon).foregroundStyle(isOn ? Color.white : .primary) }
                .buttonStyle(.borderedProminent)
                .tint(isOn ? .selected : .card)
            #endif
        }
        .font(.subheadline)
        .labelStyle(PillLabelStyle())
        .buttonBorderShape(.capsule)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("pill-\(id)")
        #if !os(macOS)
        // A capsule is lower than a finger needs, so the room above and below it counts too.
        .frame(minHeight: 44)
        #endif
        .contentShape(.rect)
        .onTapGesture(perform: action)
        .id(id)
    }
}

#if os(macOS)
/// A Mac writes white on every prominent button, whatever its tint, and its bordered ones are grey on grey.
private struct MacPill: ButtonStyle {
    let isOn: Bool
    let isQuiet: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(isOn ? Color.white : .primary)
            .padding(.horizontal, 11)
            .frame(height: 26)
            .background(isOn ? Color.selected : isQuiet ? Color.fill : .card, in: .capsule)
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
#endif

/// A list would give a label a row's wide column for its icon.
private struct PillLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon
            configuration.title
        }
    }
}

#if os(macOS)
struct SearchBar<Suggestions: View>: View {
    @Binding var text: String
    @Binding var isFocused: Bool
    let prompt: Text
    let suggestions: Suggestions
    @FocusState private var hasKeys: Bool

    var body: some View {
        HStack(spacing: 6) {
            IconImage(.search).foregroundStyle(.secondary)
            TextField("Search", text: $text, prompt: prompt)
                .labelsHidden()
                .textFieldStyle(.plain)
                .focused($hasKeys)
                .textInputSuggestions { suggestions }
                .onKeyPress(.escape) {
                    if text.isEmpty { hasKeys = false } else { text = "" }
                    return .handled
                }
                .accessibilityIdentifier("search")
            if !text.isEmpty { Button("Clear", icon: .x) { text = "" }.labelStyle(.iconOnly).buttonStyle(.plain).foregroundStyle(.secondary) }
        }
        .padding(.horizontal, 11)
        .frame(height: 30)
        .background(Color.card, in: .capsule)
        .overlay { if hasKeys { Capsule().strokeBorder(.tint, lineWidth: 2) } }
        .onChange(of: isFocused) { hasKeys = isFocused }
        .onChange(of: hasKeys) { isFocused = hasKeys }
        .contentShape(.capsule)
        .onTapGesture { hasKeys = true }
    }
}
#endif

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
