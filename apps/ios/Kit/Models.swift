import Foundation

/// What the server answers, read leniently: a field that's new, missing or of another kind never stops the rest from showing.
extension KeyedDecodingContainer {
    func lenient<T: Decodable>(_ key: Key, _ fallback: T) -> T {
        ((try? decodeIfPresent(T.self, forKey: key)) ?? nil) ?? fallback
    }
    func maybe<T: Decodable>(_ key: Key) -> T? {
        (try? decodeIfPresent(T.self, forKey: key)) ?? nil
    }
    func list<T: Decodable>(_ key: Key) -> [T] {
        let found: [Lossy<T>] = lenient(key, [])
        return found.compactMap(\.value)
    }
}

private struct Lossy<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: any Decoder) throws { value = try? T(from: decoder) }
}

/// A time as the server writes it, in milliseconds.
public typealias Millis = Double

public extension Date {
    init(millis: Millis) { self.init(timeIntervalSince1970: millis / 1000) }
    var millis: Millis { (timeIntervalSince1970 * 1000).rounded() }
}

public enum ItemType: String, Codable, Sendable, CaseIterable {
    case link, note, image, pdf, other
    public init(from decoder: any Decoder) throws {
        self = Self(rawValue: (try? decoder.singleValueContainer().decode(String.self)) ?? "") ?? .other
    }
    public static let known: [ItemType] = [.link, .note, .image, .pdf]
}

public enum ItemState: String, Codable, Sendable {
    case active, archived, trashed
    public init(from decoder: any Decoder) throws {
        self = Self(rawValue: (try? decoder.singleValueContainer().decode(String.self)) ?? "") ?? .active
    }
}

public enum ItemSort: String, Codable, Sendable, CaseIterable {
    case newest, oldest, title, site, updated
}

public struct ItemTag: Codable, Hashable, Sendable {
    public var name: String
    public var addedBy: String
    public init(name: String, addedBy: String = "person") {
        self.name = name
        self.addedBy = addedBy
    }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        addedBy = c.lenient(.addedBy, "person")
    }
}

public struct ItemFile: Codable, Hashable, Sendable {
    public var id: String
    public var mimeType: String
    public var size: Double
    public var name: String?
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        mimeType = c.lenient(.mimeType, "application/octet-stream")
        size = c.lenient(.size, 0)
        name = c.maybe(.name)
    }
}

public struct Item: Codable, Identifiable, Hashable, Sendable {
    public var id: String
    public var type: ItemType
    public var url: String?
    public var title: String
    public var summary: String?
    public var note: String
    public var previewImageUrl: String?
    public var coverUrl: String?
    public var faviconUrl: String?
    public var siteName: String?
    public var state: ItemState
    public var readLaterAt: Millis?
    public var pinnedAt: Millis?
    public var remindAt: Millis?
    public var folderId: String?
    public var createdAt: Millis
    public var updatedAt: Millis
    public var savedAt: Millis
    public var tags: [ItemTag]
    public var fetchStatus: String
    public var wordCount: Double?
    public var brokenAt: Millis?
    public var file: ItemFile?

    public init(id: String, type: ItemType, url: String? = nil, title: String = "", note: String = "", at now: Date = .now) {
        self.id = id
        self.type = type
        self.url = url
        self.title = title
        self.note = note
        state = .active
        createdAt = now.millis
        updatedAt = now.millis
        savedAt = now.millis
        tags = []
        fetchStatus = type == .link ? "pending" : "skipped"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        type = c.lenient(.type, .other)
        url = c.maybe(.url)
        title = c.lenient(.title, "")
        summary = c.maybe(.summary)
        note = c.lenient(.note, "")
        previewImageUrl = c.maybe(.previewImageUrl)
        coverUrl = c.maybe(.coverUrl)
        faviconUrl = c.maybe(.faviconUrl)
        siteName = c.maybe(.siteName)
        state = c.lenient(.state, .active)
        readLaterAt = c.maybe(.readLaterAt)
        pinnedAt = c.maybe(.pinnedAt)
        remindAt = c.maybe(.remindAt)
        folderId = c.maybe(.folderId)
        createdAt = c.lenient(.createdAt, 0)
        updatedAt = c.lenient(.updatedAt, 0)
        savedAt = c.lenient(.savedAt, 0)
        tags = c.list(.tags)
        fetchStatus = c.lenient(.fetchStatus, "ok")
        wordCount = c.maybe(.wordCount)
        brokenAt = c.maybe(.brokenAt)
        file = c.maybe(.file)
    }
}

public extension Item {
    /// The page's address, only when it's one a browser opens.
    var webURL: URL? { url.flatMap(webAddress) }

    var site: String? {
        if let siteName, !siteName.isEmpty { return siteName }
        guard let host = webURL?.host() else { return nil }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// Its title, or the best there is: a file's name, the first words of a note, or a page's address.
    var displayTitle: String? {
        let first = note.split(whereSeparator: \.isNewline).lazy.map { plain(String($0)) }.first { !$0.isEmpty }
        return [title, file?.name, first, url].lazy.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
    }

    var minutes: Int? {
        guard type == .link, let wordCount, wordCount > 0 else { return nil }
        return max(1, Int((wordCount / 230).rounded()))
    }

    /// Whether the reader has something to show. A page Aruvi is still fetching might.
    var isReadable: Bool { type != .link || (wordCount ?? 0) > 0 || fetchStatus == "pending" }

    /// What to show under a title: the summary, or a note without its markdown and the line its title repeats.
    var blurb: String {
        if let summary, !summary.isEmpty { return summary }
        var lines = note.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n")
        if let first = lines.first, plain(first) == displayTitle.map(plain) {
            lines.removeFirst()
        }
        return String(plain(lines.joined(separator: " ")).prefix(220))
    }

    private func plain(_ text: String) -> String {
        text.replacing(/[#*_>`\[\]]/, with: "").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces)
    }

    /// The picture that stands for it: an image under the Aruvi's own address, or anywhere on the web.
    var picture: String? {
        if type == .image, let file { return "/api/v1/files/\(file.id)" }
        return coverUrl ?? previewImageUrl
    }
}

/// An address a browser opens. Saved ones come from the web, so anything else, such as `javascript:`, is left alone.
public func webAddress(_ text: String) -> URL? {
    guard let url = URL(string: text), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http", url.host() != nil else { return nil }
    return url
}

public struct Highlight: Codable, Identifiable, Hashable, Sendable {
    public var id: String
    public var itemId: String
    public var quote: String
    public var prefix: String
    public var note: String
    public var createdAt: Millis

    public init(id: String, itemId: String, quote: String, prefix: String, note: String = "", at now: Date = .now) {
        self.id = id
        self.itemId = itemId
        self.quote = quote
        self.prefix = prefix
        self.note = note
        createdAt = now.millis
    }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        quote = try c.decode(String.self, forKey: .quote)
        itemId = c.lenient(.itemId, "")
        prefix = c.lenient(.prefix, "")
        note = c.lenient(.note, "")
        createdAt = c.lenient(.createdAt, 0)
    }
}

/// One item with its text, as the reader shows it and as it's kept for offline.
public struct ItemDetail: Codable, Identifiable, Hashable, Sendable {
    public var item: Item
    public var content: String?
    public var folderPath: String?
    public var highlights: [Highlight]
    public var archiveUrl: String?
    /// The items a note names with `[[title]]`.
    public var links: [ItemLink]
    public var id: String { item.id }

    private enum CodingKeys: String, CodingKey { case content, folderPath, highlights, archiveUrl, links }

    public init(item: Item) {
        self.item = item
        highlights = []
        links = []
    }
    public init(from decoder: any Decoder) throws {
        item = try Item(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        content = c.maybe(.content)
        folderPath = c.maybe(.folderPath)
        highlights = c.list(.highlights)
        archiveUrl = c.maybe(.archiveUrl)
        links = c.list(.links)
    }
    public func encode(to encoder: any Encoder) throws {
        try item.encode(to: encoder)
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(content, forKey: .content)
        try c.encodeIfPresent(folderPath, forKey: .folderPath)
        try c.encode(highlights, forKey: .highlights)
        try c.encodeIfPresent(archiveUrl, forKey: .archiveUrl)
        try c.encode(links, forKey: .links)
    }
}

public struct ItemLink: Codable, Hashable, Sendable {
    public struct Target: Codable, Hashable, Sendable { public var id: String }
    public var label: String
    public var item: Target?
}

/// Highlights with the name of what they're from.
public struct HighlightPage: Decodable, Sendable {
    public struct Entry: Decodable, Identifiable, Sendable {
        public var highlight: Highlight
        public var title: String
        public var id: String { highlight.id }

        private struct Source: Decodable { var title: String?; var url: String? }
        private enum CodingKeys: String, CodingKey { case item }
        public init(from decoder: any Decoder) throws {
            highlight = try Highlight(from: decoder)
            let source = try? decoder.container(keyedBy: CodingKeys.self).decode(Source.self, forKey: .item)
            title = [source?.title, source?.url].compactMap(\.self).first { !$0.isEmpty } ?? ""
        }
    }
    public var highlights: [Entry]
    public var nextOffset: Int?
}

/// An old save to look at again, and how many there are.
public struct ShuffledItem: Decodable, Sendable {
    public var items: [Item]
    public var left: Int
}

/// Somewhere the account is signed in.
public struct Device: Decodable, Identifiable, Sendable {
    public var id: String
    public var device: String
    public var lastActiveAt: Millis
    public var current: Bool
}

/// How much room a library takes, in bytes.
public struct StorageUsage: Codable, Equatable, Sendable {
    public enum Kind: Sendable { case files, snapshots, text, items }
    public struct Usage: Codable, Equatable, Sendable { public var count: Int; public var bytes: Int }
    /// Room for files. There's a limit only when the owner set one.
    public struct Room: Codable, Equatable, Sendable { public var used: Int; public var limit: Int? }

    public var items: Usage
    public var files: Usage
    public var snapshots: Usage
    public var text: Usage
    public var searchIndex: Int
    public var trash: Usage
    public var total: Int
    public var room: Room

    /// What the total is made of. The trash is inside these.
    public var parts: [(kind: Kind, bytes: Int)] {
        [(.files, files.bytes), (.snapshots, snapshots.bytes), (.text, text.bytes), (.items, items.bytes + searchIndex)]
    }
}

/// A change to the library, and whether it can be taken back.
public struct ActivityEntry: Decodable, Identifiable, Sendable {
    public enum Actor: String, Decodable, Sendable { case person, agent, system }
    public var id: String
    public var actor: Actor
    public var clientName: String?
    public var summary: String
    public var reason: String?
    public var itemIds: [String]
    public var canUndo: Bool
    public var canRedo: Bool
    public var undoneAt: Millis?
    public var createdAt: Millis

    private enum CodingKeys: String, CodingKey { case id, actor = "actorKind", clientName, summary, reason, itemIds, canUndo, canRedo, undoneAt, createdAt }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        actor = c.lenient(.actor, .system)
        clientName = c.maybe(.clientName)
        summary = c.lenient(.summary, "")
        reason = c.maybe(.reason)
        itemIds = c.list(.itemIds)
        canUndo = c.lenient(.canUndo, false)
        canRedo = c.lenient(.canRedo, false)
        undoneAt = c.maybe(.undoneAt)
        createdAt = c.lenient(.createdAt, 0)
    }
}

public struct ActivityPage: Decodable, Sendable {
    public var entries: [ActivityEntry]
    public var nextOffset: Int?
}

public struct ItemPage: Decodable, Sendable {
    public var items: [Item]
    public var total: Int
    public var nextOffset: Int?
    private enum CodingKeys: String, CodingKey { case items, total, nextOffset }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = c.list(.items)
        total = c.lenient(.total, items.count)
        nextOffset = c.maybe(.nextOffset)
    }
}

public struct Folder: Codable, Identifiable, Hashable, Sendable {
    public var id: String
    public var name: String
    public var parentId: String?
    /// A smart folder's saved search. Nothing can be filed in one.
    public var query: String?
    public var itemCount: Int
    public var isSmart: Bool { query != nil }

    public init(id: String, name: String, parentId: String? = nil, query: String? = nil) {
        self.id = id
        self.name = name
        self.parentId = parentId
        self.query = query
        itemCount = 0
    }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.lenient(.name, "")
        parentId = c.maybe(.parentId)
        query = c.maybe(.query)
        itemCount = c.lenient(.itemCount, 0)
    }
}

public struct FolderRow: Identifiable, Hashable, Sendable {
    public var folder: Folder
    public var depth: Int
    public var id: String { folder.id }
}

public extension [Folder] {
    /// Every folder under its parent, in order. One whose parent is missing still shows, at the top level.
    /// Each folder's own folders by its id, and those at the top by "".
    var children: [String: [Folder]] {
        let ids = Set(map(\.id))
        return Dictionary(grouping: self) { folder in folder.parentId.flatMap { ids.contains($0) ? $0 : nil } ?? "" }
    }

    func tree(filing: Bool = false) -> [FolderRow] {
        let children = (filing ? filter { !$0.isSmart } : self).children
        var rows: [FolderRow] = []
        var seen: Set<String> = []
        func walk(_ parent: String, _ depth: Int) {
            for folder in children[parent] ?? [] where seen.insert(folder.id).inserted {
                rows.append(FolderRow(folder: folder, depth: depth))
                walk(folder.id, depth + 1)
            }
        }
        walk("", 0)
        return rows
    }

    func path(of id: String) -> String {
        var names: [String] = []
        var next = first { $0.id == id }
        while let folder = next, names.count < 32 {
            names.insert(folder.name, at: 0)
            next = folder.parentId.flatMap { parent in first { $0.id == parent } }
        }
        return names.joined(separator: " / ")
    }

    func inside(_ id: String) -> Set<String> {
        var found: Set<String> = [id]
        var grew = true
        while grew {
            let more = filter { folder in folder.parentId.map(found.contains) == true && !found.contains(folder.id) }.map(\.id)
            grew = !more.isEmpty
            found.formUnion(more)
        }
        return found
    }
}

/// A folder's colour comes from its id, the same way as on the web (`apps/web/src/components/Folders.ts`).
public enum Tone: String, CaseIterable, Sendable {
    case blue = "Blue", violet = "Violet", amber = "Amber", teal = "Teal", rose = "Rose", orange = "Orange"
    public static func ofFolder(_ id: String) -> Tone {
        let sum = id.unicodeScalars.reduce(UInt32(0)) { sum, letter in
            // JavaScript reads the first half of a letter that takes two.
            let unit = UInt32(String(letter).utf16.first ?? 0)
            return sum &* 31 &+ unit
        }
        return allCases[Int(sum % UInt32(allCases.count))]
    }
}

public struct TagSummary: Codable, Identifiable, Hashable, Sendable {
    public var name: String
    public var personCount: Int
    public var aiCount: Int
    public var id: String { name }
    public var count: Int { personCount + aiCount }
    public init(name: String, personCount: Int = 0) {
        self.name = name
        self.personCount = personCount
        aiCount = 0
    }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        personCount = c.lenient(.personCount, 0)
        aiCount = c.lenient(.aiCount, 0)
    }
}

public struct SessionInfo: Decodable, Sendable {
    public struct User: Codable, Sendable, Hashable {
        public var id: String
        public var email: String
    }
    public var user: User?
    /// `admin` while nobody has an account yet, then `open` or `closed`.
    public var registration: String
    public var email: String
    public var canRegister: Bool { registration == "open" || registration == "admin" }
    public var emailWorks: Bool { email != "missing" }

    private enum CodingKeys: String, CodingKey { case user, registration, email }
    /// Strict about these two, since they're how the app tells an Aruvi from any other site.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        registration = try c.decode(String.self, forKey: .registration)
        email = try c.decode(String.self, forKey: .email)
        user = c.maybe(.user)
    }
}

public struct LibraryEvent: Decodable, Sendable {
    public var kind: String
    public var ids: [String]
    private enum CodingKeys: String, CodingKey { case kind, ids }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.lenient(.kind, "")
        ids = c.list(.ids)
    }
}
