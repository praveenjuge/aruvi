import Foundation

/// Changes waiting to be sent, one file each, in the order they were made.
///
/// The app and the share extension both write here, and either can send. An entry is claimed by renaming its file,
/// which only one of them can do, so nothing is sent twice at once. A file lock would do too, but iOS ends an app that's
/// suspended while it holds one.
public actor Outbox {
    public struct Entry: Codable, Identifiable, Sendable, Hashable {
        public let id: String
        public var change: Change
        /// Why the server wouldn't take it. Such a save stays until the person retries or removes it.
        public var failure: String?
    }

    public enum Event: Sendable {
        case sent(Entry, Outcome)
        case refused(Entry, message: String)
        case signedOut
    }

    private let folder: URL
    private let owner: String
    private let claimLasts: TimeInterval
    private var flushing: Task<Bool, Never>?
    public nonisolated let events: AsyncStream<Event>
    private let tell: AsyncStream<Event>.Continuation

    public init(folder: URL, owner: String = UUID().uuidString, claimLasts: TimeInterval = 360) {
        self.folder = folder
        self.owner = owner
        self.claimLasts = claimLasts
        (events, tell) = AsyncStream.makeStream()
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    // MARK: Adding and removing

    @discardableResult
    public func add(_ change: Change) -> Entry {
        let entry = Entry(id: nextId(), change: resolved(change))
        write(entry)
        return entry
    }

    /// Copies a file in, so it's still here when it can be sent.
    public nonisolated func keep(_ file: URL) throws -> String {
        let name = "\(newId()).file"
        try FileManager.default.copyItem(at: file, to: folder.appending(path: name))
        return name
    }
    public nonisolated func keep(_ data: Data) throws -> String {
        let name = "\(newId()).file"
        try data.write(to: folder.appending(path: name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return name
    }

    public func pending() -> [Entry] { names().compactMap { read($0) } }

    /// Takes a change back: forgets it if it's still here, or asks the server to undo it.
    public func undo(_ id: String) {
        let name = "\(id).json"
        // Claiming it first makes sure it isn't on its way right now.
        let claimed = claimName(id)
        if move(name, to: claimed) {
            if let entry = read(claimed) { drop(entry, file: claimed) } else { remove(claimed) }
        } else {
            write(Entry(id: nextId(), change: .undo(entry: id)))
        }
    }

    public func discard(_ id: String) {
        let name = "\(id).json"
        guard let entry = read(name) else { return }
        drop(entry, file: name)
    }

    public func retry(_ id: String) {
        guard var entry = read("\(id).json") else { return }
        entry.failure = nil
        write(entry)
    }

    // MARK: Sending

    /// Sends what's waiting, oldest first, and stops at the first that has to wait. Says whether nothing is left to send.
    @discardableResult
    public func flush(_ sender: some Sender) async -> Bool {
        // Something may have been added after the one that's running looked, so this looks again.
        while let flushing { _ = await flushing.value }
        let task = Task {
            let done = await run(sender)
            flushing = nil
            return done
        }
        flushing = task
        return await task.value
    }

    private func run(_ sender: some Sender) async -> Bool {
        var blocked: Set<String> = []
        var skipped: Set<String> = []
        while true {
            freeStaleClaims()
            let names = names()
            guard let name = names.first(where: { !skipped.contains(stem($0)) }) else { return true }
            // Someone else is sending this one. What follows may need it, so it waits its turn.
            guard name.hasSuffix(".json"), !name.contains(".claim-") else { return false }
            guard let entry = read(name) else {
                // Another version of the app may still read it.
                skipped.insert(stem(name))
                continue
            }
            if entry.failure != nil || blocked.contains(where: { entry.change.mentions($0) }) {
                if let made = entry.change.newId { blocked.insert(made) }
                skipped.insert(entry.id)
                continue
            }
            let claimed = claimName(entry.id)
            guard move(name, to: claimed) else { continue }
            var undoing: String?
            if case .undo(let target) = entry.change {
                undoing = results().activities[target]
                // It did nothing, or was refused, so there's nothing to take back.
                if undoing == nil {
                    remove(claimed)
                    continue
                }
            }
            do throws(APIError) {
                let outcome = try await sender.send(entry.change, files: folder, undoing: undoing)
                record(entry, outcome)
                remove(claimed)
                if case .saveFile(_, let file, _, _, _, _, _) = entry.change { remove(file) }
                tell.yield(.sent(entry, outcome))
            } catch {
                switch error {
                case .refused(_, let message, _):
                    if entry.change.isSave {
                        var kept = entry
                        kept.failure = message
                        write(kept)
                    }
                    remove(claimed)
                    tell.yield(.refused(entry, message: message))
                case .signedOut:
                    _ = move(claimed, to: name)
                    tell.yield(.signedOut)
                    return false
                case .offline, .busy, .notAruvi:
                    _ = move(claimed, to: name)
                    return false
                }
            }
        }
    }

    // MARK: Results

    /// What the server called things, kept for a while so a later change or an undo can name them.
    private struct Results: Codable {
        var activities: [String: String] = [:]
        var ids: [String: String] = [:]
        var order: [String] = []
    }

    private var resultsFile: URL { folder.appending(path: "results") }
    private func results() -> Results {
        (try? Data(contentsOf: resultsFile)).flatMap { try? JSONDecoder().decode(Results.self, from: $0) } ?? Results()
    }

    public func serverId(for id: String) -> String { results().ids[id] ?? id }

    private func record(_ entry: Entry, _ outcome: Outcome) {
        var results = results()
        results.activities[entry.id] = outcome.activity
        results.order.append(entry.id)
        if let made = entry.change.newId, let given = outcome.serverId, given != made {
            results.ids[made] = given
            results.order.append(made)
            for name in names() where !name.contains(".claim-") {
                guard var waiting = read(name) else { continue }
                waiting.change = waiting.change.replacing(made, with: given)
                write(waiting)
            }
        }
        while results.order.count > 400 {
            let old = results.order.removeFirst()
            results.activities[old] = nil
            results.ids[old] = nil
        }
        if let data = try? JSONEncoder().encode(results) { try? data.write(to: resultsFile, options: .atomic) }
    }

    /// A change made to something the server has since given its own id.
    private func resolved(_ change: Change) -> Change {
        results().ids.reduce(change) { $0.mentions($1.key) ? $0.replacing($1.key, with: $1.value) : $0 }
    }

    // MARK: Files

    private var lastId = ""
    /// Two made in the same millisecond still sort in the order they were made.
    private func nextId() -> String {
        var id = newId()
        while id <= lastId { id = newId(at: Date(timeIntervalSinceNow: 0.001)) }
        lastId = id
        return id
    }

    private func names() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).filter { $0.hasSuffix(".json") }.sorted { stem($0) < stem($1) }
    }
    private func stem(_ name: String) -> String { String(name.prefix(36)) }
    private func claimName(_ id: String) -> String { "\(id).claim-\(owner).json" }

    private func freeStaleClaims() {
        for name in names() where name.contains(".claim-") {
            let file = folder.appending(path: name)
            // Renaming keeps a file's date, so the claim's age is in its own attribute.
            let changed = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date ?? .distantPast
            if Date.now.timeIntervalSince(changed) > claimLasts { _ = move(name, to: "\(stem(name)).json") }
        }
    }

    private func move(_ name: String, to other: String) -> Bool {
        let target = folder.appending(path: other)
        guard (try? FileManager.default.moveItem(at: folder.appending(path: name), to: target)) != nil else { return false }
        try? FileManager.default.setAttributes([.modificationDate: Date.now], ofItemAtPath: target.path)
        return true
    }
    private func drop(_ entry: Entry, file: String) {
        remove(file)
        if case .saveFile(_, let bytes, _, _, _, _, _) = entry.change { remove(bytes) }
        // What was done to it since means nothing without it.
        guard let made = entry.change.newId else { return }
        for name in names() where !name.contains(".claim-") {
            if let waiting = read(name), waiting.change.mentions(made) { remove(name) }
        }
    }
    private func remove(_ name: String) { try? FileManager.default.removeItem(at: folder.appending(path: name)) }
    private func read(_ name: String) -> Entry? {
        (try? Data(contentsOf: folder.appending(path: name))).flatMap { try? JSONDecoder().decode(Entry.self, from: $0) }
    }
    private func write(_ entry: Entry) {
        guard let data = try? JSONEncoder().encode(entry) else { return }
        try? data.write(to: folder.appending(path: "\(entry.id).json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
