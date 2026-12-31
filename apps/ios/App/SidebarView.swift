import AruviKit
import SwiftUI

/// The library's places, folders and tags, beside it on iPad and Mac. How it looks is the system's.
struct SidebarView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var naming: FolderNaming?
    @State private var moving: Folder?
    @AppStorage("sidebar.folders") private var showsFolders = true
    @AppStorage("sidebar.tags") private var showsTags = true
    @AppStorage("sidebar.library") private var showsLibrary = false
    @AppStorage("sidebar.open") private var open = ""

    var body: some View {
        List(selection: shown) {
            Section {
                place(.everything)
                place(.later)
                place(.pinned)
                Label("Highlights", icon: .highlighter).spot(.route(.highlights))
                place(.reminders)
                Label("Shuffle", icon: .shuffle).spot(.route(.shuffle))
            }
            Section(isExpanded: $showsFolders) {
                let children = store.folders.children
                ForEach(children[""] ?? []) { FolderBranch(folder: $0, children: children, open: $open, naming: $naming, moving: $moving) }
            } header: {
                SidebarHeader(title: "Folders", action: "New folder", icon: .folderPlus) { naming = .new(parent: nil) }
            }
            if !store.tags.isEmpty {
                Section(isExpanded: $showsTags) {
                    ForEach(store.tags.sorted { $0.count > $1.count }.prefix(10)) { tag in
                        Label(verbatim: tag.name, icon: .tag).spot(.route(.place(.tag(tag.name))), count: tag.count)
                    }
                } header: {
                    SidebarHeader(title: "Tags", action: "All tags", icon: .tags) { navigator.go(to: .tags) }
                }
            }
            Section("Library", isExpanded: $showsLibrary) {
                ForEach(Place.loose, id: \.self) { place($0) }
                Label("Activity", icon: .activity).spot(.route(.activity))
                place(.archive)
                place(.trash)
            }
            #if !os(macOS)
            Section { Label("Settings", icon: .settings).spot(.settings) }
            #endif
        }
        .listStyle(.sidebar)
        .inSidebar()
        #if !os(macOS)
        .navigationTitle("Aruvi")
        .pageTitle(.small)
        #endif
        .accessibilityIdentifier("sidebar")
        .folderSheets(naming: $naming, moving: $moving)
    }

    enum Spot: Hashable { case route(Navigator.Route), settings }

    private var shown: Binding<Spot?> {
        Binding { navigator.spotShown } set: {
            switch $0 {
            case .route(let route): navigator.go(to: route)
            case .settings: navigator.settings()
            case nil: break
            }
        }
    }

    private func place(_ place: Place) -> some View {
        Label { Text(place.fixedTitle) } icon: { IconImage(place.icon) }.spot(.route(.place(place)))
    }
}

private extension View {
    func spot(_ spot: SidebarView.Spot, count: Int = 0) -> some View { modifier(SpotRow(spot: spot, count: count)) }
}

/// A Mac greys what's picked as soon as something else has the keyboard, which here is nearly always. This keeps it
/// coloured for as long as the window is in front, in the system's own shape.
private struct SpotRow: ViewModifier {
    let spot: SidebarView.Spot
    let count: Int
    @Environment(Navigator.self) private var navigator
    #if os(macOS)
    @Environment(\.appearsActive) private var isActive

    private var isLit: Bool { isActive && navigator.spotShown == spot }

    func body(content: Content) -> some View {
        content
            .badge(count > 0 ? Text(count, format: .number).foregroundStyle(isLit ? Color.white : .secondary) : nil)
            .foregroundStyle(isLit ? Color.white : .primary)
            .environment(\.isLit, isLit)
            .tag(spot)
            .listRowBackground(isLit ? RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.selected).padding(.horizontal, 10) : nil)
    }
    #else
    func body(content: Content) -> some View { content.badge(count).tag(spot) }
    #endif
}

private extension Navigator {
    var spotShown: SidebarView.Spot { tab == .settings ? .settings : .route(root) }
}

/// A folder, and those inside it behind the system's triangle.
private struct FolderBranch: View {
    let folder: Folder
    let children: [String: [Folder]]
    @Binding var open: String
    @Binding var naming: FolderNaming?
    @Binding var moving: Folder?
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var isTarget = false

    var body: some View {
        if let inside = children[folder.id] {
            DisclosureGroup(isExpanded: isOpen) {
                ForEach(inside) { FolderBranch(folder: $0, children: children, open: $open, naming: $naming, moving: $moving) }
            } label: {
                #if os(macOS)
                row
                #else
                // A tap on the name would only unfold it, and leave no way to open the folder itself.
                Button { navigator.go(to: .folder(folder.id)) } label: { row.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect) }.buttonStyle(.plain)
                #endif
            }
        } else { row }
    }

    private var row: some View {
        FolderLabel(folder: folder)
            .spot(.route(.place(.folder(folder.id))), count: folder.itemCount)
            .contextMenu { FolderMenu(folder: folder, naming: $naming, moving: $moving).inMenu() }
            .draggable(Carried(kind: .folder, id: folder.id))
            .dropDestination(for: Carried.self) { things, _ in store.drop(things, into: folder) } isTargeted: { isTarget = $0 && !folder.isSmart }
            .background { if isTarget { RoundedRectangle(cornerRadius: 6).fill(.tint.opacity(0.25)).padding(.horizontal, -6) } }
            .accessibilityIdentifier("folder")
    }

    private var isOpen: Binding<Bool> {
        Binding { open.split(separator: "\n").contains { $0 == folder.id } } set: { isOpen in
            let others = open.split(separator: "\n").filter { $0 != folder.id }.map(String.init)
            open = (isOpen ? others + [folder.id] : others).joined(separator: "\n")
        }
    }
}

/// A section's name, with one thing to do there. A Mac shows it when the pointer is on it.
private struct SidebarHeader: View {
    let title: LocalizedStringKey
    let action: LocalizedStringKey
    let icon: Icon
    let act: () -> Void
    @State private var isHovering = false

    var body: some View {
        HStack {
            Text(title)
            Spacer()
            Button(action, icon: icon, action: act).labelStyle(.iconOnly).buttonStyle(.borderless)
                #if os(macOS)
                .opacity(isHovering || isVoiceOverOn ? 1 : 0)
                #endif
        }
        .contentShape(.rect)
        .onHover { isHovering = $0 }
        .contextMenu { Button(action, icon: icon, action: act).inMenu() }
    }
}
