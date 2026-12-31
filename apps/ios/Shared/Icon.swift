import SwiftUI

/// Aruvi's own icons, as symbols that follow the text beside them. `scripts/icons.txt` says which Vadivam icon each one is.
enum Icon: String {
    case everything, later, read, pin, unpin, archive, unarchive, trash, restore, folder, folders, tags, link, note, image, pdf, scan, search
    case plus, settings, sliders, grid, list, ellipsis, external, share, copy, pencil, highlighter, clock, info, check, x, undo, user, logout
    case offline, refresh, mail, explore, shuffle, device, newest, oldest, title, site, untagged, unfiled, broken, fetching, unsent, problem
    case theme, language, storage, snapshot, activity, agent, redo, attach
    case tag = "hash"
    case folderPlus = "folder.plus"
    case folderSearch = "folder.search"

    var name: String { "i.\(rawValue)" }
}

/// An icon. Menus and a Mac's sidebar draw them as big as Apple's own, and everywhere else they're a little smaller. Both sizes follow the text.
struct IconImage: View {
    let icon: Icon
    @Environment(\.hasFullIcons) private var isFull
    @Environment(\.isLit) private var isLit

    init(_ icon: Icon) { self.icon = icon }

    /// The words beside an icon, or its button's label, say what it is. VoiceOver would read out the file's name.
    var body: some View {
        let image = Image(decorative: isFull ? icon.name : "\(icon.name).small")
        // A Mac's sidebar gives icons a colour of its own, which stays when the row is picked.
        if isLit { image.foregroundStyle(.white) } else { image }
    }
}

extension EnvironmentValues {
    @Entry fileprivate var hasFullIcons = false
    /// Whether it's on the colour of what's picked, where any other colour is hard to see.
    @Entry var isLit = false
}

extension View {
    /// For what's inside a menu.
    func inMenu() -> some View { environment(\.hasFullIcons, true) }

    func inSidebar() -> some View {
        #if os(macOS)
        environment(\.hasFullIcons, true)
        #else
        self
        #endif
    }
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
