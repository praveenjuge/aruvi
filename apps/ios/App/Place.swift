import AruviKit
import SwiftUI

/// Somewhere in the library that lists items.
enum Place: Hashable, Codable {
    case everything, later, pinned, reminders, untagged, unfiled, broken, archive, trash
    case folder(String)
    case tag(String)

    static let main: [Place] = [.everything, .later, .pinned, .archive]
    /// What may need a tag, a folder or another look.
    static let loose: [Place] = [.untagged, .unfiled, .broken]

    var icon: Icon {
        switch self {
        case .everything: .everything
        case .later: .later
        case .pinned: .pin
        case .reminders: .clock
        case .untagged: .untagged
        case .unfiled: .unfiled
        case .broken: .broken
        case .archive: .archive
        case .trash: .trash
        case .folder: .folder
        case .tag: .tag
        }
    }

    var fixedTitle: LocalizedStringResource {
        switch self {
        case .everything: "Everything"
        case .later: "Read later"
        case .pinned: "Pinned"
        case .reminders: "Reminders"
        case .untagged: "Untagged"
        case .unfiled: "Not in a folder"
        case .broken: "Broken links"
        case .archive: LocalizedStringResource("place.archive", defaultValue: "Archive")
        case .trash: "Trash"
        case .folder: "Folder"
        case .tag: "Tag"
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
        case .reminders: "is:reminder"
        case .untagged: "is:untagged"
        case .unfiled: "is:unfiled"
        case .broken: "is:broken"
        case .archive: "is:archived"
        case .trash: "is:trashed"
        case .tag(let name): filter("tag", name)
        }
    }
}

/// A filter as the server's search reads it.
func filter(_ key: String, _ value: String) -> String { value.contains(where: \.isWhitespace) ? "\(key):\"\(value)\"" : "\(key):\(value)" }

/// A list the server can answer.
struct ItemQuery: Hashable {
    var place: Place
    var narrowing = Narrowing()
    var text = ""
    var sort: ItemSort?

    var q: String {
        ([place.words, narrowing.type.map { "type:\($0.rawValue)" } ?? ""] + Narrowing.Status.allCases.filter(narrowing.statuses.contains).map { "is:\($0.rawValue)" } + [text])
            .filter { !$0.isEmpty }.joined(separator: " ")
    }
    var folder: String? { if case .folder(let id) = place { id } else { nil } }
    var key: String { "\(q)|\(folder ?? "")|\(sort?.rawValue ?? "")" }
    /// Everything in a place, which is what's kept on the device.
    var isWhole: Bool { narrowing.isEmpty && text.isEmpty }

    /// Whether an item belongs here, as far as this device can tell. Nothing when only the server knows.
    func holds(_ item: Item, folders: [Folder]) -> Bool? {
        guard let narrowed = narrows(item, folders: folders) else { return nil }
        return narrowed && !text.isEmpty ? nil : narrowed
    }

    private func narrows(_ item: Item, folders: [Folder]) -> Bool? {
        if let type = narrowing.type, item.type != type { return false }
        if narrowing.statuses.contains(.later), item.readLaterAt == nil { return false }
        if narrowing.statuses.contains(.pinned), item.pinnedAt == nil { return false }
        if narrowing.statuses.contains(.reminder), item.remindAt == nil { return false }
        guard let isHere = place.holds(item, folders: folders) else { return nil }
        // An item doesn't say whether it has highlights.
        return isHere && narrowing.statuses.contains(.highlighted) ? nil : isHere
    }

    /// Finds what it can among the items on this device, for when the server can't be asked.
    func finds(_ item: Item, folders: [Folder]) -> Bool {
        guard narrows(item, folders: folders) == true else { return false }
        let words = text.split(separator: " ").filter { !$0.contains(":") }
        if words.isEmpty { return text.isEmpty }
        let written = [item.title, item.note, item.url ?? "", item.summary ?? "", item.tags.map(\.name).joined(separator: " ")].joined(separator: " ")
        return words.allSatisfy { written.localizedCaseInsensitiveContains($0) }
    }
}

extension Place {
    fileprivate func holds(_ item: Item, folders: [Folder]) -> Bool? {
        switch self {
        case .everything: return item.state == .active
        case .later: return item.state == .active && item.readLaterAt != nil
        case .pinned: return item.state == .active && item.pinnedAt != nil
        case .reminders: return item.state == .active && item.remindAt != nil
        case .untagged: return item.state == .active && item.tags.isEmpty
        case .unfiled: return item.state == .active && item.folderId == nil
        case .broken: return item.state == .active && item.brokenAt != nil
        case .archive: return item.state == .archived
        case .trash: return item.state == .trashed
        case .folder(let id): return folders.first { $0.id == id }?.isSmart == true ? nil : item.state == .active && item.folderId == id
        case .tag(let name): return item.state == .active && item.tags.contains { $0.name == name || $0.name.hasPrefix("\(name)/") }
        }
    }
}
