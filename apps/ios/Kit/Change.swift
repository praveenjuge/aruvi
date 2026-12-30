import Foundation

/// What to change about items. Nothing means "leave it as it is"; clearing a folder or a reminder is a value of its own.
public struct Patch: Codable, Hashable, Sendable {
    public enum Folder: Codable, Hashable, Sendable { case none, id(String) }
    public enum Reminder: Codable, Hashable, Sendable { case never, at(Millis) }

    public var title: String?
    public var note: String?
    public var folder: Folder?
    public var addTags: [String]?
    public var removeTags: [String]?
    public var archived: Bool?
    public var readLater: Bool?
    public var pinned: Bool?
    public var remind: Reminder?

    public init(title: String? = nil, note: String? = nil, folder: Folder? = nil, addTags: [String]? = nil, removeTags: [String]? = nil,
                archived: Bool? = nil, readLater: Bool? = nil, pinned: Bool? = nil, remind: Reminder? = nil) {
        self.title = title
        self.note = note
        self.folder = folder
        self.addTags = addTags
        self.removeTags = removeTags
        self.archived = archived
        self.readLater = readLater
        self.pinned = pinned
        self.remind = remind
    }

    var body: [String: JSON] {
        var body: [String: JSON] = [:]
        if let title { body["title"] = .string(title) }
        if let note { body["note"] = .string(note) }
        switch folder {
        case .none?: body["folderId"] = .null
        case .id(let id)?: body["folderId"] = .string(id)
        case nil: break
        }
        if let addTags { body["addTags"] = JSON(addTags) }
        if let removeTags { body["removeTags"] = JSON(removeTags) }
        if let archived { body["archived"] = .bool(archived) }
        if let readLater { body["readLater"] = .bool(readLater) }
        if let pinned { body["pinned"] = .bool(pinned) }
        switch remind {
        case .never?: body["remindAt"] = .null
        case .at(let time)?: body["remindAt"] = .number(time)
        case nil: break
        }
        return body
    }

    public func apply(to item: inout Item, at now: Date = .now) {
        if let title { item.title = title }
        if let note { item.note = note }
        switch folder {
        case .none?: item.folderId = nil
        case .id(let id)?: item.folderId = id
        case nil: break
        }
        if let removeTags { item.tags.removeAll { removeTags.contains($0.name) } }
        for tag in addTags ?? [] {
            item.tags.removeAll { $0.name == tag }
            item.tags.append(ItemTag(name: tag))
        }
        if let archived, item.state != .trashed { item.state = archived ? .archived : .active }
        if let readLater { item.readLaterAt = readLater ? item.readLaterAt ?? now.millis : nil }
        if let pinned { item.pinnedAt = pinned ? item.pinnedAt ?? now.millis : nil }
        switch remind {
        case .never?: item.remindAt = nil
        case .at(let time)?: item.remindAt = time
        case nil: break
        }
    }
}

/// One thing someone did, as it waits to be sent.
public enum Change: Codable, Hashable, Sendable {
    case saveLink(id: String, url: String, html: String? = nil, title: String? = nil, note: String? = nil, tags: [String] = [], folder: String? = nil)
    case saveNote(id: String, title: String? = nil, note: String, tags: [String] = [], folder: String? = nil)
    /// `file` is a name in the outbox, which holds the bytes until they're sent.
    case saveFile(id: String, file: String, name: String, mime: String, note: String? = nil, tags: [String] = [], folder: String? = nil)
    case update(ids: [String], Patch)
    case trash(ids: [String])
    case restore(ids: [String])
    case deleteForever(ids: [String])
    case emptyTrash
    case refetch(ids: [String])
    case addHighlight(Highlight)
    case noteHighlight(id: String, item: String, note: String)
    case removeHighlight(id: String, item: String)
    case makeFolder(id: String, name: String, parent: String?, query: String?)
    case renameFolder(id: String, name: String)
    case moveFolder(id: String, parent: String?)
    case deleteFolder(id: String)
    case renameTag(name: String, to: String)
    case deleteTag(name: String)
    /// Takes back an earlier entry of the outbox.
    case undo(entry: String)
}

public extension Change {
    /// Whether it brings something new, which must never be thrown away because the server wouldn't take it.
    var isSave: Bool {
        switch self {
        case .saveLink, .saveNote, .saveFile: true
        default: false
        }
    }

    /// The id a new thing has on this device until the server gives it its own.
    var newId: String? {
        switch self {
        case .saveLink(let id, _, _, _, _, _, _), .saveNote(let id, _, _, _, _), .saveFile(let id, _, _, _, _, _, _), .makeFolder(let id, _, _, _): id
        case .addHighlight(let highlight): highlight.id
        default: nil
        }
    }

    /// The item a save shows as before the server has it.
    var placeholder: Item? {
        var item: Item
        let tags: [String], folder: String?
        switch self {
        case .saveLink(let id, let url, _, let title, let note, let given, let into):
            item = Item(id: id, type: .link, url: url.contains("://") ? url : "https://\(url)", title: title ?? "", note: note ?? "")
            (tags, folder) = (given, into)
        case .saveNote(let id, let title, let note, let given, let into):
            let first = note.split(separator: "\n").first.map { $0.replacing(/^#+\s*/, with: "") } ?? ""
            item = Item(id: id, type: .note, title: title ?? String(first.prefix(120)), note: note)
            (tags, folder) = (given, into)
        case .saveFile(let id, _, let name, let mime, let note, let given, let into):
            item = Item(id: id, type: mime == "application/pdf" ? .pdf : .image, title: (name as NSString).deletingPathExtension, note: note ?? "")
            (tags, folder) = (given, into)
        default: return nil
        }
        item.tags = tags.map { ItemTag(name: $0) }
        item.folderId = folder
        return item
    }

    /// Shows the change on an item before the server has made it.
    func apply(to item: inout Item) {
        switch self {
        case .update(let ids, let patch) where ids.contains(item.id): patch.apply(to: &item)
        case .trash(let ids) where ids.contains(item.id): item.state = .trashed
        case .restore(let ids) where ids.contains(item.id): item.state = .active
        case .refetch(let ids) where ids.contains(item.id): item.fetchStatus = "pending"
        case .renameTag(let name, let to):
            guard item.tags.contains(where: { $0.name == name }) else { return }
            item.tags.removeAll { $0.name == to }
            for index in item.tags.indices where item.tags[index].name == name { item.tags[index].name = to }
        case .deleteTag(let name): item.tags.removeAll { $0.name == name }
        default: break
        }
    }

    func apply(to detail: inout ItemDetail) {
        apply(to: &detail.item)
        switch self {
        case .addHighlight(let highlight) where highlight.itemId == detail.id:
            if !detail.highlights.contains(where: { $0.id == highlight.id }) { detail.highlights.append(highlight) }
        case .noteHighlight(let id, _, let note):
            for index in detail.highlights.indices where detail.highlights[index].id == id { detail.highlights[index].note = note }
        case .removeHighlight(let id, _): detail.highlights.removeAll { $0.id == id }
        default: break
        }
    }

    func apply(to folders: inout [Folder]) {
        switch self {
        case .makeFolder(let id, let name, let parent, let query):
            if !folders.contains(where: { $0.id == id }) { folders.append(Folder(id: id, name: name, parentId: parent, query: query)) }
        case .renameFolder(let id, let name): for index in folders.indices where folders[index].id == id { folders[index].name = name }
        case .moveFolder(let id, let parent): for index in folders.indices where folders[index].id == id { folders[index].parentId = parent }
        case .deleteFolder(let id):
            let parent = folders.first { $0.id == id }?.parentId
            folders.removeAll { $0.id == id }
            for index in folders.indices where folders[index].parentId == id { folders[index].parentId = parent }
        default: break
        }
    }

    /// The same change once the server has given something its own id.
    func replacing(_ old: String, with new: String) -> Change {
        func swap(_ id: String) -> String { id == old ? new : id }
        func swap(_ id: String?) -> String? { id == old ? new : id }
        switch self {
        case .saveLink(let id, let url, let html, let title, let note, let tags, let folder):
            return .saveLink(id: id, url: url, html: html, title: title, note: note, tags: tags, folder: swap(folder))
        case .saveNote(let id, let title, let note, let tags, let folder):
            return .saveNote(id: id, title: title, note: note, tags: tags, folder: swap(folder))
        case .saveFile(let id, let file, let name, let mime, let note, let tags, let folder):
            return .saveFile(id: id, file: file, name: name, mime: mime, note: note, tags: tags, folder: swap(folder))
        case .update(let ids, var patch):
            if case .id(let id)? = patch.folder { patch.folder = .id(swap(id)) }
            return .update(ids: ids.map(swap), patch)
        case .trash(let ids): return .trash(ids: ids.map(swap))
        case .restore(let ids): return .restore(ids: ids.map(swap))
        case .deleteForever(let ids): return .deleteForever(ids: ids.map(swap))
        case .refetch(let ids): return .refetch(ids: ids.map(swap))
        case .addHighlight(var highlight):
            highlight.itemId = swap(highlight.itemId)
            return .addHighlight(highlight)
        case .noteHighlight(let id, let item, let note): return .noteHighlight(id: swap(id), item: swap(item), note: note)
        case .removeHighlight(let id, let item): return .removeHighlight(id: swap(id), item: swap(item))
        case .makeFolder(let id, let name, let parent, let query): return .makeFolder(id: id, name: name, parent: swap(parent), query: query)
        case .renameFolder(let id, let name): return .renameFolder(id: swap(id), name: name)
        case .moveFolder(let id, let parent): return .moveFolder(id: swap(id), parent: swap(parent))
        case .deleteFolder(let id): return .deleteFolder(id: swap(id))
        case .emptyTrash, .renameTag, .deleteTag, .undo: return self
        }
    }

    func mentions(_ id: String) -> Bool { newId != id && replacing(id, with: "\u{0}") != self }
}

/// What came of a change that was sent.
public struct Outcome: Sendable, Equatable {
    /// The entry in the activity log, which undoing it needs. A change that did nothing has none.
    public var activity: String?
    /// The id the server gave what was made here.
    public var serverId: String?
    public var item: Item?
    public init(activity: String? = nil, serverId: String? = nil, item: Item? = nil) {
        self.activity = activity
        self.serverId = serverId
        self.item = item
    }
}

public protocol Sender: Sendable {
    /// `undoing` is the activity entry an `undo` takes back.
    func send(_ change: Change, files: URL, undoing: String?) async throws(APIError) -> Outcome
}

extension Client {
    private struct Answer: Decodable {
        struct Result: Decodable { var activityId: String? }
        struct Named: Decodable { var id: String }
        var change: Result?
        var activityId: String?
        var item: Item?
        var folder: Named?
        var highlight: Named?
        private enum CodingKeys: String, CodingKey { case change, activityId, item, folder, highlight }
        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            change = c.maybe(.change)
            activityId = c.maybe(.activityId)
            item = c.maybe(.item)
            folder = c.maybe(.folder)
            highlight = c.maybe(.highlight)
        }
        var outcome: Outcome { Outcome(activity: change?.activityId ?? activityId, serverId: item?.id ?? folder?.id ?? highlight?.id, item: item) }
    }

    /// - Parameter withIds: whether this Aruvi takes ids made here.
    public func perform(_ change: Change, files: URL, undoing: String?, withIds: Bool) async throws(APIError) -> Outcome {
        func call(_ method: String, _ path: String, _ body: [String: JSON]? = nil) async throws(APIError) -> Outcome {
            let data = try await send(method, path, body: body.map(JSON.object))
            return (try? JSONDecoder().decode(Answer.self, from: data))?.outcome ?? Outcome()
        }
        func fields(_ given: [String: JSON?]) -> [String: JSON] { given.compactMapValues { $0 } }

        switch change {
        case .saveLink(let id, let url, let html, let title, let note, let tags, let folder):
            return try await call("POST", "/api/v1/items/links", fields([
                "id": withIds ? .string(id) : nil, "url": .string(url), "html": html.map(JSON.string), "title": title.map(JSON.string),
                "note": note.map(JSON.string), "tags": tags.isEmpty ? nil : JSON(tags), "folderId": folder.map(JSON.string)
            ]))
        case .saveNote(let id, let title, let note, let tags, let folder):
            return try await call("POST", "/api/v1/items/notes", fields([
                "id": withIds ? .string(id) : nil, "title": title.map(JSON.string), "note": .string(note),
                "tags": tags.isEmpty ? nil : JSON(tags), "folderId": folder.map(JSON.string)
            ]))
        case .saveFile(let id, let file, let name, let mime, let note, let tags, let folder):
            var form: [(String, String)] = []
            if withIds { form.append(("id", id)) }
            if let note, !note.isEmpty { form.append(("note", note)) }
            if !tags.isEmpty { form.append(("tags", tags.joined(separator: ","))) }
            if let folder { form.append(("folderId", folder)) }
            let data = try await upload(files.appending(path: file), name: name, mime: mime, fields: form)
            return (try? JSONDecoder().decode(Answer.self, from: data))?.outcome ?? Outcome()
        case .update(let ids, let patch):
            // Only one item at a time has a title and a note.
            if ids.count == 1, let id = ids.first { return try await call("PATCH", "/api/v1/items/\(id)", patch.body) }
            return try await call("POST", "/api/v1/items/bulk", patch.body.merging(["ids": JSON(ids)]) { $1 })
        case .trash(let ids): return try await call("POST", "/api/v1/items/trash", ["ids": JSON(ids)])
        case .restore(let ids): return try await call("POST", "/api/v1/items/restore", ["ids": JSON(ids)])
        case .deleteForever(let ids): return try await call("POST", "/api/v1/items/delete-forever", ["ids": JSON(ids)])
        case .emptyTrash: return try await call("POST", "/api/v1/items/empty-trash")
        case .refetch(let ids): return try await call("POST", "/api/v1/items/refetch", ["ids": JSON(ids)])
        case .addHighlight(let highlight):
            return try await call("POST", "/api/v1/highlights", fields([
                "itemId": .string(highlight.itemId), "quote": .string(highlight.quote), "prefix": .string(highlight.prefix),
                "note": highlight.note.isEmpty ? nil : .string(highlight.note)
            ]))
        case .noteHighlight(let id, _, let note): return try await call("PATCH", "/api/v1/highlights/\(id)", ["note": .string(note)])
        case .removeHighlight(let id, _): return try await call("DELETE", "/api/v1/highlights/\(id)")
        case .makeFolder(_, let name, let parent, let query):
            return try await call("POST", "/api/v1/folders", fields(["name": .string(name), "parentId": parent.map(JSON.string), "query": query.map(JSON.string)]))
        case .renameFolder(let id, let name): return try await call("PATCH", "/api/v1/folders/\(id)", ["name": .string(name)])
        case .moveFolder(let id, let parent): return try await call("PATCH", "/api/v1/folders/\(id)", ["parentId": JSON(parent)])
        case .deleteFolder(let id): return try await call("DELETE", "/api/v1/folders/\(id)")
        case .renameTag(let name, let to): return try await call("POST", "/api/v1/tags/merge", ["tags": JSON([name]), "into": .string(to)])
        case .deleteTag(let name): return try await call("POST", "/api/v1/tags/delete", ["names": JSON([name])])
        case .undo:
            guard let undoing else { return Outcome() }
            return try await call("POST", "/api/v1/activity/\(undoing)/undo")
        }
    }
}

/// Sends changes to an Aruvi, having asked once whether it takes ids made here.
public actor ServerSender: Sender {
    private let client: Client
    private var withIds: Bool?
    public init(_ client: Client) { self.client = client }

    public func send(_ change: Change, files: URL, undoing: String?) async throws(APIError) -> Outcome {
        if withIds == nil, change.isSave { withIds = try? await client.takesIds() }
        return try await client.perform(change, files: files, undoing: undoing, withIds: withIds ?? false)
    }
}
