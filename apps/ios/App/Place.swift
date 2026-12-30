import AruviKit
import SwiftUI

/// Somewhere in the library that lists items.
enum Place: Hashable, Codable {
    case everything, later, pinned, archive, trash
    case folder(String)
    case tag(String)
    case search(String)

    static let main: [Place] = [.everything, .later, .pinned, .archive]

    var icon: Icon {
        switch self {
        case .everything: .everything
        case .later: .later
        case .pinned: .pin
        case .archive: .archive
        case .trash: .trash
        case .folder: .folder
        case .tag: .tag
        case .search: .search
        }
    }

    var fixedTitle: LocalizedStringResource {
        switch self {
        case .everything: "Everything"
        case .later: "Read later"
        case .pinned: "Pinned"
        case .archive: "Archive"
        case .trash: "Trash"
        case .folder: "Folder"
        case .tag: "Tag"
        case .search: "Search"
        }
    }

    func title(in folders: [Folder]) -> String {
        switch self {
        case .folder(let id): folders.first { $0.id == id }?.name ?? String(localized: fixedTitle)
        case .tag(let name): name
        default: String(localized: fixedTitle)
        }
    }

    fileprivate var words: String {
        switch self {
        case .everything, .folder: ""
        case .later: "is:later"
        case .pinned: "is:pinned"
        case .archive: "is:archived"
        case .trash: "is:trashed"
        case .tag(let name): filter("tag", name)
        case .search(let text): text
        }
    }
}

/// A filter as the server's search reads it.
func filter(_ key: String, _ value: String) -> String { value.contains(where: \.isWhitespace) ? "\(key):\"\(value)\"" : "\(key):\(value)" }

/// A list the server can answer.
struct ItemQuery: Hashable {
    var place: Place
    var type: ItemType?
    var sort: ItemSort?

    var q: String { [place.words, type.map { "type:\($0.rawValue)" } ?? ""].filter { !$0.isEmpty }.joined(separator: " ") }
    var folder: String? { if case .folder(let id) = place { id } else { nil } }
    var key: String { "\(q)|\(folder ?? "")|\(sort?.rawValue ?? "")" }

    /// Whether an item belongs here, as far as this device can tell. Nothing when only the server knows.
    func holds(_ item: Item, folders: [Folder]) -> Bool? {
        if let type, item.type != type { return false }
        switch place {
        case .everything: return item.state == .active
        case .later: return item.state == .active && item.readLaterAt != nil
        case .pinned: return item.state == .active && item.pinnedAt != nil
        case .archive: return item.state == .archived
        case .trash: return item.state == .trashed
        case .folder(let id): return folders.first { $0.id == id }?.isSmart == true ? nil : item.state == .active && item.folderId == id
        case .tag(let name): return item.state == .active && item.tags.contains { $0.name == name || $0.name.hasPrefix("\(name)/") }
        case .search: return item.state == .trashed ? false : nil
        }
    }

    /// Finds what it can among the items on this device, for when the server can't be asked.
    func finds(_ item: Item, folders: [Folder]) -> Bool {
        if let holds = holds(item, folders: folders) { return holds }
        guard case .search(let text) = place, item.state == .active else { return false }
        let words = text.split(separator: " ").filter { !$0.contains(":") }
        let written = [item.title, item.note, item.url ?? "", item.summary ?? "", item.tags.map(\.name).joined(separator: " ")].joined(separator: " ")
        return !words.isEmpty && words.allSatisfy { written.localizedCaseInsensitiveContains($0) }
    }
}
