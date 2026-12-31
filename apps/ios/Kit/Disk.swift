import Foundation

/// What stays on the device, in the folder the app shares with its extensions.
public struct Disk: Sendable {
    public let root: URL
    public init(root: URL) {
        self.root = root
        for folder in [root, details, outbox, pictures] { try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    }

    public static let shared: Disk = {
        #if DEBUG && os(macOS)
        // A copy that's being tested keeps away from what the real one holds.
        if let home = ProcessInfo.processInfo.environment["ARUVI_HOME"] { return Disk(root: URL(filePath: home, directoryHint: .isDirectory)) }
        #endif
        let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: AccountStore.group)
        return Disk(root: (group ?? URL.applicationSupportDirectory).appending(path: "Aruvi", directoryHint: .isDirectory))
    }()

    public var details: URL { root.appending(path: "details", directoryHint: .isDirectory) }
    public var outbox: URL { root.appending(path: "outbox", directoryHint: .isDirectory) }
    public var pictures: URL { root.appending(path: "pictures", directoryHint: .isDirectory) }
    private var libraryFile: URL { root.appending(path: "library.json") }

    /// The lists as they were last seen.
    public struct Library: Codable, Sendable {
        public var items: [String: Item] = [:]
        public var lists: [String: [String]] = [:]
        public var folders: [Folder] = []
        public var tags: [TagSummary] = []
        public init() {}
        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            items = c.lenient(.items, [:])
            lists = c.lenient(.lists, [:])
            folders = c.list(.folders)
            tags = c.list(.tags)
        }
    }

    public func library() -> Library { read(libraryFile) ?? Library() }
    public func keep(_ library: Library) { write(library, to: libraryFile) }

    /// How much room the library took, when it was last asked.
    public struct Storage: Codable, Equatable, Sendable {
        public var usage: StorageUsage
        public var keepsSnapshots: Bool
        public init(usage: StorageUsage, keepsSnapshots: Bool) { (self.usage, self.keepsSnapshots) = (usage, keepsSnapshots) }
    }
    private var storageFile: URL { root.appending(path: "storage.json") }
    public func storage() -> Storage? { read(storageFile) }
    public func keep(_ storage: Storage) { write(storage, to: storageFile) }

    /// The room all of this takes on the device, in bytes.
    public var size: Int {
        let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.totalFileAllocatedSizeKey])
        var size = 0
        while let file = files?.nextObject() as? URL { size += (try? file.resourceValues(forKeys: [.totalFileAllocatedSizeKey]).totalFileAllocatedSize) ?? 0 }
        return size
    }

    public func detail(_ id: String) -> ItemDetail? { read(detailFile(id)) }
    public func keep(_ detail: ItemDetail) { write(detail, to: detailFile(detail.id)) }
    public func forget(_ id: String) { try? FileManager.default.removeItem(at: detailFile(id)) }
    public func hasDetail(_ id: String) -> Bool { FileManager.default.fileExists(atPath: detailFile(id).path) }

    /// Keeps the text of `wanted` and of the items opened most recently, and lets the rest go.
    public func trimDetails(keeping wanted: Set<String>, recent: Int = 100) {
        let files = (try? FileManager.default.contentsOfDirectory(at: details, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        let others = files.filter { !wanted.contains($0.deletingPathExtension().lastPathComponent) }
        let dated = others.map { ($0, (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast) }
        for (file, _) in dated.sorted(by: { $0.1 > $1.1 }).dropFirst(recent) { try? FileManager.default.removeItem(at: file) }
    }

    /// Everything this device holds of the library. Signing out ends here.
    public func wipe() {
        for file in (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] {
            try? FileManager.default.removeItem(at: file)
        }
        _ = Disk(root: root)
    }

    private func detailFile(_ id: String) -> URL {
        // Ids are UUIDs, but they come from a server, and this one becomes a path.
        details.appending(path: id.filter { $0.isLetter || $0.isNumber || $0 == "-" } + ".json")
    }

    private func read<T: Decodable>(_ file: URL) -> T? {
        (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }
    private func write(_ value: some Encodable, to file: URL) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
