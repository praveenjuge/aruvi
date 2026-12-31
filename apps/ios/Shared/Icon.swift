import SwiftUI

/// Aruvi's own icons, as symbols that follow the text beside them. `scripts/icons.txt` says which Vadivam icon each one is.
enum Icon: String {
    case everything, later, read, pin, unpin, archive, unarchive, trash, restore, folder, folders, tags, link, note, image, pdf, scan, search
    case plus, settings, sliders, grid, list, ellipsis, external, share, copy, pencil, highlighter, clock, info, check, x, undo, user, logout
    case offline, refresh, mail, explore, shuffle, device, newest, oldest, title, site, untagged, unfiled, broken, fetching, unsent, problem
    case theme, language, storage, snapshot, activity, agent, redo
    case tag = "hash"
    case folderPlus = "folder.plus"
    case folderSearch = "folder.search"

    var name: String { "i.\(rawValue)" }
}

/// An icon. A menu draws them at a size of its own, and everywhere else they're a little smaller. Both sizes follow the text.
struct IconImage: View {
    let icon: Icon
    @Environment(\.isInMenu) private var isInMenu

    init(_ icon: Icon) { self.icon = icon }

    /// The words beside an icon, or its button's label, say what it is. VoiceOver would read out the file's name.
    var body: some View { Image(decorative: isInMenu ? icon.name : "\(icon.name).small") }
}

extension EnvironmentValues {
    @Entry fileprivate var isInMenu = false
}

extension View {
    /// For what's inside a menu.
    func inMenu() -> some View { environment(\.isInMenu, true) }
}

extension Label where Title == Text, Icon == IconImage {
    init(_ title: LocalizedStringKey, icon: SymbolIcon) {
        self.init { Text(title) } icon: { IconImage(icon) }
    }
    init(verbatim title: String, icon: SymbolIcon) {
        self.init { Text(verbatim: title) } icon: { IconImage(icon) }
    }
}

/// `Label` has an `Icon` of its own, which hides ours inside its extensions.
typealias SymbolIcon = Icon
