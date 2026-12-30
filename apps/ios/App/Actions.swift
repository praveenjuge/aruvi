import AruviKit
import Foundation

/// What people do to their library, in the words each change is named by.
extension Store {
    func toggleLater(_ item: Item) {
        let later = item.readLaterAt == nil
        make(.update(ids: [item.id], Patch(readLater: later)), saying: later ? String(localized: "Added to Read later") : String(localized: "Marked read"))
    }
    func togglePin(_ item: Item) {
        let pinned = item.pinnedAt == nil
        make(.update(ids: [item.id], Patch(pinned: pinned)), saying: pinned ? String(localized: "Pinned") : String(localized: "Unpinned"))
    }
    func toggleArchive(_ item: Item) {
        let archived = item.state != .archived
        make(.update(ids: [item.id], Patch(archived: archived)), saying: archived ? String(localized: "Archived") : String(localized: "Moved back to the library"))
    }
    func trash(_ item: Item) { make(.trash(ids: [item.id]), saying: String(localized: "Moved to trash")) }
    func restore(_ item: Item) { make(.restore(ids: [item.id]), saying: String(localized: "Restored")) }

    func move(_ id: String, to folder: String?) {
        guard items[id]?.folderId != folder else { return }
        let name = folder.flatMap { id in folders.first { $0.id == id }?.name }
        make(.update(ids: [id], Patch(folder: folder.map(Patch.Folder.id) ?? Patch.Folder.none)),
             saying: name.map { String(localized: "Moved to \($0)") } ?? String(localized: "Taken out of its folder"))
    }
    func move(_ id: String, toNew name: String) { move(id, to: makeFolder(name)) }

    func setTags(_ new: [String], on id: String) {
        let old = items[id]?.tags.map(\.name) ?? []
        let added = new.filter { !old.contains($0) }, removed = old.filter { !new.contains($0) }
        guard !added.isEmpty || !removed.isEmpty else { return }
        make(.update(ids: [id], Patch(addTags: added.isEmpty ? nil : added, removeTags: removed.isEmpty ? nil : removed)))
    }
    func remind(_ id: String, at date: Date?) {
        make(.update(ids: [id], Patch(remind: date.map { .at($0.millis) } ?? .never)), saying: date == nil ? String(localized: "Reminder cleared") : String(localized: "Reminder set"))
    }

    @discardableResult
    func makeFolder(_ name: String, in parent: String? = nil, query: String? = nil) -> String {
        let id = newId()
        make(.makeFolder(id: id, name: name, parent: parent, query: query))
        return id
    }

    /// Saves what someone typed: a link on each line, or else a note.
    func save(_ text: String, folder: String?, tags: [String]) {
        let lines = text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if !lines.isEmpty, lines.allSatisfy(Address.isLink) {
            for line in lines { make(.saveLink(id: newId(), url: line, tags: tags, folder: folder), saying: String(localized: "Link saved")) }
        } else if !lines.isEmpty {
            make(.saveNote(id: newId(), note: text.trimmingCharacters(in: .whitespacesAndNewlines), tags: tags, folder: folder), saying: String(localized: "Note saved"))
        }
    }
    func save(_ data: Data, name: String, mime: String, folder: String?, tags: [String]) {
        guard data.count <= 50 << 20 else {
            toast = Toast(text: String(localized: "Files can be at most 50 MB."))
            return
        }
        guard let file = try? keepFile(data) else {
            toast = Toast(text: String(localized: "Couldn't upload \(name)."))
            return
        }
        make(.saveFile(id: newId(), file: file, name: name, mime: mime, tags: tags, folder: folder), saying: String(localized: "File saved"))
    }

    func highlight(_ id: String, quote: String, prefix: String, note: String = "") {
        make(.addHighlight(Highlight(id: newId(), itemId: id, quote: quote, prefix: prefix, note: note)), saying: String(localized: "Highlighted"))
    }
}
