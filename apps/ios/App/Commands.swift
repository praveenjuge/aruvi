import AruviKit
import SwiftUI

extension FocusedValues {
    @Entry var navigator: Navigator?
    @Entry var store: Store?
}

/// The window that came to the front last. Nothing has the focus until the first tap, and the shortcuts should work before that.
@Observable final class Front {
    static let shared = Front()
    private(set) var navigator: Navigator?
    private(set) var store: Store?

    func came(_ navigator: Navigator, _ store: Store) { (self.navigator, self.store) = (navigator, store) }
    func went(_ navigator: Navigator) { if self.navigator === navigator { (self.navigator, store) = (nil, nil) } }
}

/// The menus on a Mac, and what holding ⌘ shows on an iPad.
struct AppCommands: Commands {
    @FocusedValue(\.navigator) private var focused
    @FocusedValue(\.store) private var focusedStore

    private var navigator: Navigator? { focused ?? Front.shared.navigator }
    private var store: Store? { focusedStore ?? Front.shared.store }

    private var item: Item? { navigator?.selected.flatMap { store?.items[store!.current($0)] } }

    /// A Mac's Add is a window of its own, so it works whatever is in front.
    private var canAdd: Bool {
        #if os(macOS)
        AddWindow.open != nil
        #else
        navigator != nil
        #endif
    }
    private func add() {
        #if os(macOS)
        AddWindow.open?()
        #else
        navigator?.add()
        #endif
    }

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Add", icon: .plus) { add() }.keyboardShortcut("n").disabled(!canAdd)
            Button("New Folder", icon: .folderPlus) { store?.makeFolder(String(localized: "New folder")) }.keyboardShortcut("n", modifiers: [.command, .shift]).disabled(store == nil)
        }
        SidebarCommands()
        InspectorCommands()
        #if !os(macOS)
        CommandGroup(replacing: .appSettings) {
            Button("Settings…", icon: .settings) { navigator?.settings() }.keyboardShortcut(",")
        }
        #endif
        CommandGroup(after: .toolbar) {
            Button("Refresh", icon: .refresh) { Task { await store?.sync() } }.keyboardShortcut("r").disabled(store == nil)
        }
        CommandMenu("Go") {
            Button("Everything", icon: .everything) { navigator?.go(to: .everything) }.keyboardShortcut("1")
            Button("Read later", icon: .later) { navigator?.go(to: .later) }.keyboardShortcut("2")
            Button("Pinned", icon: .pin) { navigator?.go(to: .pinned) }.keyboardShortcut("3")
            Button("Archive", icon: .archive) { navigator?.go(to: .archive) }.keyboardShortcut("4")
            Divider()
            Button("Search", icon: .search) { navigator?.search() }.keyboardShortcut("f")
        }
        CommandMenu("Item") {
            Group {
                Button(item?.readLaterAt == nil ? "Read later" : "Mark read", icon: .later) { if let item { store?.toggleLater(item) } }.keyboardShortcut("l")
                Button(item?.pinnedAt == nil ? "Pin" : "Unpin", icon: .pin) { if let item { store?.togglePin(item) } }.keyboardShortcut("p", modifiers: [.command, .shift])
                Button(item?.state == .archived ? "Unarchive" : "Archive", icon: .archive) { if let item { store?.toggleArchive(item) } }.keyboardShortcut("e")
                Button("Open original", icon: .external) { if let url = item?.webURL { navigator?.visit(url) } }.keyboardShortcut("o").disabled(item?.webURL == nil)
                Divider()
                Button("Move to trash", icon: .trash) { if let item { store?.trash(item) } }.keyboardShortcut(.delete)
            }
            .disabled(item == nil)
        }
    }
}
