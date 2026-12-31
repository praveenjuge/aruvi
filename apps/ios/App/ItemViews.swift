import AruviKit
import SwiftUI

/// A saved picture, fetched with the sign-in when it's the Aruvi's own.
struct Picture: View {
    static let small: CGFloat = 800
    static let large: CGFloat = 2400
    let address: String
    var size = small
    var fits = false
    /// Shows when there's no picture to be had, like a site's icon in a format only browsers draw.
    var otherwise: ItemType?
    @Environment(Store.self) private var store
    @State private var image: UIImage?
    @State private var isMissing = false

    var body: some View {
        Color.clear
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().aspectRatio(contentMode: fits ? .fit : .fill).transition(.opacity)
                } else if isMissing, let otherwise {
                    IconImage(otherwise.icon).foregroundStyle(otherwise.color).fixedSize()
                }
            }
            .clipped()
            .task(id: address) {
                let found = await Pictures.shared.picture(address, for: store.client, size: size)
                withAnimation(.easeOut(duration: 0.15)) { (image, isMissing) = (found, found == nil) }
            }
            .accessibilityHidden(true)
    }
}

struct SiteIcon: View {
    let item: Item
    @ScaledMetric(relativeTo: .caption) private var size = 16

    var body: some View {
        if let address = item.faviconUrl {
            Picture(address: address, size: 64, otherwise: item.type).frame(width: size, height: size).clipShape(.rect(cornerRadius: 3))
        } else {
            IconImage(item.type.icon).foregroundStyle(item.type.color)
        }
    }
}

/// Where it's from, how long it takes, and whether something is off.
struct ItemMeta: View {
    let item: Item
    var showsDate = false

    var body: some View {
        HStack(spacing: 6) {
            SiteIcon(item: item)
            if let site = item.site { Text(verbatim: site).lineLimit(1) } else { Text(item.type.label) }
            if let minutes = item.minutes { Text("\(minutes) min").layoutPriority(1) }
            if item.fetchStatus == "pending" {
                Text("Fetching…").layoutPriority(1)
            } else if item.fetchStatus == "failed" {
                Text("Couldn't fetch").foregroundStyle(.red).layoutPriority(1)
            } else if item.brokenAt != nil {
                Text("Broken").foregroundStyle(.red).layoutPriority(1)
            }
            Spacer(minLength: 0)
            if item.remindAt != nil { IconImage(.clock).accessibilityLabel("Reminder") }
            if item.pinnedAt != nil { IconImage(.pin).foregroundStyle(Tone.amber.color).accessibilityLabel("Pinned") }
            if item.readLaterAt != nil { IconImage(.later).foregroundStyle(.tint).accessibilityLabel("Read later") }
            if showsDate { Text(Date(millis: item.savedAt), format: .relative(presentation: .numeric, unitsStyle: .narrow)).layoutPriority(1) }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }
}

/// An item's name on one line, with a small mark for what's unfinished or wrong. Every list and grid shows it like this.
struct ItemName: View {
    let item: Item
    @Environment(Store.self) private var store
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        HStack(spacing: 6) {
            Text(verbatim: item.shownTitle).lineLimit(textSize.isAccessibilitySize ? 2 : 1).truncationMode(.tail)
            Spacer(minLength: 0)
            ForEach(marks, id: \.icon) { mark in IconImage(mark.icon).font(.footnote).foregroundStyle(mark.color) }
        }
        .accessibilityElement()
        .accessibilityLabel(Text(verbatim: spoken))
    }

    private struct Mark {
        var icon: Icon
        var color: Color
        var words: LocalizedStringResource
    }

    private var marks: [Mark] {
        var marks: [Mark] = []
        if let entry = store.waiting.first(where: { $0.change.placeholder?.id == item.id }) {
            marks.append(entry.failure == nil ? Mark(icon: .unsent, color: .secondary, words: "Not sent yet") : Mark(icon: .problem, color: .red, words: "Couldn't save"))
        } else if item.fetchStatus == "pending" {
            marks.append(Mark(icon: .fetching, color: .secondary, words: "Fetching…"))
        } else if item.fetchStatus == "failed" {
            marks.append(Mark(icon: .problem, color: .red, words: "Couldn't fetch"))
        } else if item.brokenAt != nil {
            marks.append(Mark(icon: .broken, color: .red, words: "Broken"))
        }
        if item.pinnedAt != nil { marks.append(Mark(icon: .pin, color: Tone.amber.color, words: "Pinned")) }
        return marks
    }

    /// What it is and where it's from aren't drawn, but VoiceOver still says them.
    private var spoken: String {
        ([item.shownTitle, String(localized: item.type.label), item.site].compactMap(\.self) + marks.map { String(localized: $0.words) }).joined(separator: ", ")
    }
}

struct ItemRow: View {
    let item: Item
    @ScaledMetric private var size = 44

    var body: some View {
        HStack(spacing: 12) {
            ItemMedia(item: item, iconFont: .body, showsText: false).frame(width: size, height: size).clipShape(.rect(cornerRadius: 8))
            ItemName(item: item)
        }
        .padding(.vertical, 2)
        .contentShape(.rect)
    }
}

struct ItemCard: View {
    let item: Item
    var isSelected = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Color.clear.aspectRatio(4 / 3, contentMode: .fit).overlay { ItemMedia(item: item, iconFont: .largeTitle, showsText: true) }.clipped()
            ItemName(item: item).font(.subheadline.weight(.medium)).padding(12)
        }
        .background(Color(.secondarySystemGroupedBackground))
        .clipShape(.rect(cornerRadius: 16))
        .overlay { if isSelected { RoundedRectangle(cornerRadius: 16).strokeBorder(.tint, lineWidth: 2) } }
        .contentShape(.rect(cornerRadius: 16))
        .contentShape(.contextMenuPreview, .rect(cornerRadius: 16))
    }
}

/// An item's picture, or a note's words, or the icon of where it's from.
private struct ItemMedia: View {
    let item: Item
    let iconFont: Font
    let showsText: Bool

    var body: some View {
        Color(.tertiarySystemFill).overlay(alignment: showsText && isNote ? .topLeading : .center) {
            if let picture = item.picture {
                Picture(address: picture, size: showsText ? 600 : 160, otherwise: item.type)
            } else if showsText, isNote {
                Text(verbatim: item.blurb).font(.footnote).foregroundStyle(.secondary).padding(12)
            } else if let icon = item.faviconUrl {
                Picture(address: icon, size: 128, otherwise: item.type).frame(width: showsText ? 40 : 22, height: showsText ? 40 : 22).clipShape(.rect(cornerRadius: showsText ? 8 : 4))
            } else {
                IconImage(item.type.icon).font(iconFont).foregroundStyle(item.type.color)
            }
        }
        .accessibilityHidden(true)
    }

    private var isNote: Bool { item.type == .note && item.picture == nil && !item.blurb.isEmpty }
}

/// What a long press shows of an item.
struct ItemPreview: View {
    let item: Item
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let picture = item.picture { Picture(address: picture).frame(height: 180) }
            VStack(alignment: .leading, spacing: 8) {
                Text(verbatim: item.shownTitle).font(.headline)
                if !item.blurb.isEmpty { Text(verbatim: item.blurb).font(.subheadline).foregroundStyle(.secondary).lineLimit(8) }
                ItemMeta(item: item)
            }
            .padding()
        }
        .frame(width: 340)
        .background(Color(.systemBackground))
    }
}

/// Everything that can be done to an item from a menu.
struct ItemMenu: View {
    let item: Item
    var showsOpen = true
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @Binding var filing: Filing?

    enum Filing: Identifiable, Hashable {
        case folder(String), tags(String)
        var id: Self { self }
    }

    var body: some View {
        if item.state == .trashed {
            Button("Restore", icon: .restore) { store.restore(item) }
            Button("Delete forever", icon: .trash, role: .destructive) { store.confirming = item }
        } else {
            if showsOpen {
                if !item.isReadable { Button("Details", icon: .info) { navigator.openDetails(item.id) } }
                if let url = item.webURL { Button("Open original", icon: .external) { navigator.visit(url) } }
            }
            Section {
                Button(item.readLaterAt == nil ? "Read later" : "Mark read", icon: item.readLaterAt == nil ? .later : .read) { store.toggleLater(item) }
                Button(item.pinnedAt == nil ? "Pin" : "Unpin", icon: item.pinnedAt == nil ? .pin : .unpin) { store.togglePin(item) }
                Button("Move to folder…", icon: .folder) { filing = .folder(item.id) }
                Button("Add tags…", icon: .tag) { filing = .tags(item.id) }
            }
            if let url = item.webURL {
                Section {
                    Button("Copy link", icon: .copy) {
                        UIPasteboard.general.url = url
                        store.toast = .init(text: String(localized: "Link copied"))
                    }
                    ShareLink(item: url) { Label("Share", icon: .share) }
                }
            }
            Section {
                Button(item.state == .archived ? "Unarchive" : "Archive", icon: item.state == .archived ? .unarchive : .archive) { store.toggleArchive(item) }
                Button("Move to trash", icon: .trash, role: .destructive) { store.trash(item) }
            }
        }
    }
}

extension Button where Label == SwiftUI.Label<Text, IconImage> {
    init(_ title: LocalizedStringKey, icon: SymbolIcon, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(title, icon: icon) }
    }
}

extension View {
    /// The sheets an item's menu opens.
    func filing(_ filing: Binding<ItemMenu.Filing?>) -> some View { modifier(FilingSheets(filing: filing)) }
}

private struct FilingSheets: ViewModifier {
    @Binding var filing: ItemMenu.Filing?
    @Environment(Store.self) private var store

    func body(content: Content) -> some View {
        content.sheet(item: $filing) { filing in
            NavigationStack {
                Group {
                    switch filing {
                    case .folder(let id):
                        FolderChooser(folders: store.folders, selected: store.items[id]?.folderId, make: { store.move(id, toNew: $0) }) { store.move(id, to: $0) }
                    case .tags(let id):
                        TagChooser(known: store.tags.map(\.name), tags: Binding { store.items[id]?.tags.map(\.name) ?? [] } set: { store.setTags($0, on: id) })
                    }
                }
                .toolbar { ToolbarItem(placement: .confirmationAction) { DoneButton() } }
            }
            .presentationDetents([.medium, .large])
        }
    }
}

struct DoneButton: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View { Button { dismiss() } label: { Label("Done", icon: .check) }.accessibilityIdentifier("done") }
}
