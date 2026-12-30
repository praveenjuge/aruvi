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

struct ItemRow: View {
    let item: Item
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: item.shownTitle).font(.headline).lineLimit(type.isAccessibilitySize ? 4 : 2)
                if !item.blurb.isEmpty { Text(verbatim: item.blurb).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                ItemMeta(item: item).padding(.top, 2)
            }
            if let picture = item.picture, !type.isAccessibilitySize {
                Picture(address: picture, size: 240, otherwise: item.type).frame(width: 72, height: 72).background(.quaternary).clipShape(.rect(cornerRadius: 10))
            }
        }
        .padding(.vertical, 4)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

struct ItemCard: View {
    let item: Item
    var isSelected = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            media.frame(maxWidth: .infinity).aspectRatio(4 / 3, contentMode: .fit).clipped()
            VStack(alignment: .leading, spacing: 6) {
                Text(verbatim: item.shownTitle).font(.subheadline.weight(.semibold)).lineLimit(2, reservesSpace: true)
                ItemMeta(item: item)
            }
            .padding(12)
        }
        .background(Color(.secondarySystemGroupedBackground))
        .clipShape(.rect(cornerRadius: 16))
        .overlay {
            RoundedRectangle(cornerRadius: 16).strokeBorder(isSelected ? AnyShapeStyle(.tint) : AnyShapeStyle(.separator.opacity(0.5)), lineWidth: isSelected ? 2 : 0.5)
        }
        .contentShape(.rect(cornerRadius: 16))
        .contentShape(.contextMenuPreview, .rect(cornerRadius: 16))
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var media: some View {
        if let picture = item.picture {
            Picture(address: picture, size: 600, otherwise: item.type).background(.quaternary)
        } else if item.type == .note, !item.blurb.isEmpty {
            Tone.amber.color.opacity(0.1).overlay(alignment: .topLeading) {
                Text(verbatim: item.blurb).font(.footnote).foregroundStyle(.secondary).padding(12)
            }
        } else {
            item.type.color.opacity(0.1).overlay {
                if let icon = item.faviconUrl {
                    Picture(address: icon, size: 128, otherwise: item.type).frame(width: 40, height: 40).clipShape(.rect(cornerRadius: 8))
                } else {
                    IconImage(item.type.icon).font(.largeTitle).foregroundStyle(item.type.color)
                }
            }
        }
    }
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
