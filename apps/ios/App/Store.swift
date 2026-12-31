import AruviKit
import Network
import SwiftUI
import WidgetKit

/// The signed-in person's library: what's on this device, what the server says, and what's on its way there.
@Observable final class Store {
    struct List: Equatable {
        var ids: [String] = []
        var total = 0
        var nextOffset: Int?
        var isLoading = false
        /// Whether the server has answered since the app opened.
        var isFresh = false
        var problem: String?
    }

    struct Toast: Identifiable {
        let id = UUID()
        var text: String
        var undo: (() -> Void)?
        /// The item it was about, when it was just saved.
        var made: String?

        var hasButton: Bool { undo != nil || made != nil }
        /// VoiceOver needs longer to get to a button.
        fileprivate var time: Duration { .seconds(isVoiceOverOn ? 15 : hasButton ? 5 : 3) }
    }

    let account: Account
    let client: Client
    private(set) var items: [String: Item] = [:]
    private(set) var lists: [ItemQuery: List] = [:]
    private(set) var details: [String: ItemDetail] = [:]
    private(set) var folders: [Folder] = []
    private(set) var tags: [TagSummary] = []
    private(set) var waiting: [Outbox.Entry] = []
    /// How many items a few places hold, once someone has looked.
    private(set) var counts: [Place: Int] = [:]
    /// How much room the library takes, as last heard.
    private(set) var storage: Disk.Storage?
    private(set) var isOffline = false
    /// The sign-in ended on the server. Nothing is wiped, so changes that wait can go out after signing in again.
    private(set) var needsSignIn = false
    /// What just happened, for a few seconds. The time runs here and not in the view, which comes and goes.
    var toast: Toast? {
        didSet {
            guard let toast else { return toastTime.cancel() }
            guard toast.id != oldValue?.id else { return }
            toastTime.start(toast.time) { [weak self] in self?.toast = nil }
        }
    }
    let toastTime = Countdown()
    /// The item someone is about to delete for good.
    var confirming: Item?

    private let outbox: Outbox
    private let sender: ServerSender
    private let disk = Disk.shared
    /// The ids the server gave to things made here, for screens that still have the old one.
    private var renamed: [String: String] = [:]
    private var visible: [ItemQuery: Int] = [:]
    private var kept: [String: [String]] = [:]
    private var lastAdd: Task<Void, Never>?
    private var keeping: Task<Void, Never>?
    private var refreshing: Task<Void, Never>?
    private var isStopped = false
    private let edits = Edits()
    private let undone = Undone()
    private let snapshots = Choice()

    init(_ account: Account) {
        self.account = account
        client = Client(account)
        outbox = Outbox(folder: disk.outbox)
        sender = ServerSender(client)
        let library = disk.library()
        items = library.items
        folders = library.folders
        tags = library.tags
        kept = library.lists
        storage = disk.storage()
    }

    /// Lets go of everything, so nothing is written back after the device is wiped.
    func stop() {
        isStopped = true
        keeping?.cancel()
        refreshing?.cancel()
    }

    var failures: [Outbox.Entry] { waiting.filter { $0.failure != nil } }
    var waitingCount: Int { waiting.count { $0.failure == nil } }

    // MARK: Running

    /// Follows the server and the connection for as long as the app is in front.
    func run() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.followOutbox() }
            group.addTask { await self.followConnection() }
            group.addTask { await self.followServer() }
            group.addTask { await self.sync() }
        }
    }

    private func followOutbox() async {
        await updateWaiting()
        for await event in outbox.events {
            switch event {
            case .sent(let entry, let outcome):
                edits.note()
                if let made = entry.change.newId, let given = outcome.serverId, given != made { rename(made, to: given) }
                await updateWaiting()
                if let item = outcome.item { merge([item]) }
                refreshSoon()
            case .refused(let entry, let message):
                await updateWaiting()
                toast = Toast(text: message.isEmpty ? String(localized: "Something went wrong. Please try again.") : message)
                if case .addHighlight(let highlight) = entry.change { details[highlight.itemId]?.highlights.removeAll { $0.id == highlight.id } }
                refreshSoon()
            case .signedOut:
                needsSignIn = true
            }
        }
    }

    private func followConnection() async {
        let monitor = NWPathMonitor()
        for await path in monitor {
            if path.status == .satisfied {
                if isOffline { await sync() }
            } else {
                isOffline = true
            }
        }
    }

    private func followServer() async {
        await LiveUpdates(client).listen { update in
            switch update {
            case .reconnected: await self.sync()
            case .changed(let events): await self.changed(events)
            }
        }
    }

    private func changed(_ events: [LibraryEvent]) {
        for id in events.flatMap(\.ids) where details[id] != nil { Task { await loadDetail(id) } }
        refreshSoon()
    }

    /// Many changes often come at once, and one look covers them all.
    private func refreshSoon() {
        refreshing?.cancel()
        refreshing = Task {
            try? await Task.sleep(for: .milliseconds(400))
            if !Task.isCancelled { await refresh() }
        }
    }

    /// Sends what's waiting, then reads everything on screen again.
    func sync() async {
        await outbox.flush(sender)
        await updateWaiting()
        await refresh()
        if !isOffline { await keepForOffline() }
    }

    func refresh() async {
        async let folders: Void = loadFolders()
        async let tags: Void = loadTags()
        _ = await (folders, tags)
        for query in visible.keys { await load(query) }
        if !counts.isEmpty { await loadCounts() }
    }

    /// Asks for something that changes made here show up in.
    private func read<T: Sendable>(_ work: (Client) async throws(APIError) -> T) async throws(APIError) -> T {
        try await edits.read { () async throws(APIError) -> T in try await ask(work) }
    }

    @discardableResult
    private func ask<T: Sendable>(_ work: (Client) async throws(APIError) -> T) async throws(APIError) -> T {
        do throws(APIError) {
            let answer = try await work(client)
            isOffline = false
            return answer
        } catch {
            if error == .offline { isOffline = true }
            if error == .signedOut { needsSignIn = true }
            throw error
        }
    }

    // MARK: Lists

    func show(_ query: ItemQuery) async {
        visible[query, default: 0] += 1
        if lists[query] == nil { lists[query] = fromDevice(query) }
        await load(query)
    }
    func hide(_ query: ItemQuery) {
        visible[query, default: 1] -= 1
        if visible[query] == 0 {
            visible[query] = nil
            if !query.text.isEmpty { lists[query] = nil }
        }
    }

    private func fromDevice(_ query: ItemQuery) -> List {
        if let ids = kept[query.key] { return List(ids: ids.filter { items[$0] != nil }, total: ids.count, isLoading: true) }
        let found = items.values.filter { query.finds($0, folders: folders) }.sorted { $0.savedAt > $1.savedAt }.map(\.id)
        return List(ids: found, total: found.count, isLoading: true)
    }

    func load(_ query: ItemQuery) async {
        lists[query, default: List()].isLoading = true
        // A list someone has scrolled down stays as long as it was.
        let wanted = min(max(60, lists[query]?.isFresh == true ? lists[query]!.ids.count : 60), 200)
        do throws(APIError) {
            let page = try await read { client async throws(APIError) in try await client.items(q: query.q, folder: query.folder, sort: query.sort, limit: wanted) }
            merge(page.items, tidying: false)
            var ids = page.items.map(\.id)
            for entry in waiting.reversed() {
                if let item = entry.change.placeholder, query.holds(items[item.id] ?? item, folders: folders) == true, !ids.contains(item.id) { ids.insert(item.id, at: 0) }
            }
            ids = undone.into(ids, shown: lists[query]?.ids ?? [])
            ids.removeAll { id in items[id].map { query.holds($0, folders: folders) == false } ?? true }
            lists[query] = List(ids: ids, total: page.total, nextOffset: page.nextOffset, isFresh: true)
            keepSoon(query)
        } catch {
            guard lists[query] != nil else { return }
            lists[query]!.isLoading = false
            lists[query]!.problem = lists[query]!.ids.isEmpty ? error.text : nil
        }
    }

    func loadMore(_ query: ItemQuery) async {
        guard let list = lists[query], let offset = list.nextOffset, !list.isLoading else { return }
        lists[query]!.isLoading = true
        do throws(APIError) {
            let page = try await ask { client async throws(APIError) in try await client.items(q: query.q, folder: query.folder, sort: query.sort, offset: offset) }
            merge(page.items, tidying: false)
            let new = page.items.map(\.id).filter { !lists[query]!.ids.contains($0) }
            lists[query]!.ids += new
            lists[query]!.nextOffset = page.nextOffset
        } catch {}
        lists[query]?.isLoading = false
    }

    func items(in query: ItemQuery) -> [Item] { lists[query]?.ids.compactMap { items[$0] } ?? [] }

    /// Takes the server's word for items, with what's still waiting here on top.
    private func merge(_ new: [Item], tidying: Bool = true) {
        for var item in new.compactMap(undone.over) {
            for entry in waiting { entry.change.apply(to: &item) }
            items[item.id] = item
            if details[item.id] != nil { details[item.id]!.item = item }
        }
        if tidying { tidyLists() }
    }

    /// Moves items between lists as soon as a change is made, without asking the server.
    private func tidyLists(adding ids: [String] = []) {
        for (query, list) in lists {
            var shown = list.ids.filter { id in items[id].map { query.holds($0, folders: folders) != false } ?? false }
            for id in ids where !shown.contains(id) {
                if let item = items[id], query.holds(item, folders: folders) == true { shown.insert(id, at: 0) }
            }
            guard shown != list.ids else { continue }
            lists[query]!.total += shown.count - list.ids.count
            lists[query]!.ids = shown
        }
    }

    func loadFolders() async {
        if var new = try? await read({ client async throws(APIError) in try await client.folders() }) {
            for entry in waiting { entry.change.apply(to: &new) }
            folders = new
        }
    }
    func loadTags() async {
        if let new = try? await read({ client async throws(APIError) in try await client.tags() }) { tags = new }
    }

    func loadCounts() async {
        let client = client
        await withTaskGroup(of: (Place, Int?).self) { group in
            for place in [.later, .pinned, .reminders, .archive, .trash] + Place.loose {
                let words = ItemQuery(place: place).q
                group.addTask { (place, try? await client.items(q: words, limit: 1).total) }
            }
            for await (place, total) in group { if let total { counts[place] = total } }
        }
    }

    func loadStorage() async {
        guard let usage = try? await ask({ client async throws(APIError) in try await client.storage() }) else { return }
        let answer = try? await snapshots.read { () async throws(APIError) in try await ask { client async throws(APIError) in try await client.keepsSnapshots() } }
        guard let keeps = answer ?? storage?.keepsSnapshots, !isStopped else { return }
        storage = Disk.Storage(usage: usage, keepsSnapshots: keeps)
        disk.keep(storage!)
    }

    func keepSnapshots(_ on: Bool) async {
        let before = storage?.keepsSnapshots
        storage?.keepsSnapshots = on
        do throws(APIError) {
            try await snapshots.send { () async throws(APIError) in try await ask { client async throws(APIError) in try await client.keepSnapshots(on) } }
            if let storage, !isStopped { disk.keep(storage) }
        } catch {
            if let before { storage?.keepsSnapshots = before }
            toast = Toast(text: error.text)
        }
    }

    // MARK: One item

    /// Takes in an item that came from somewhere other than a list, so it can be changed here.
    func know(_ item: Item) { if items[item.id] == nil { items[item.id] = item } }

    func current(_ id: String) -> String { renamed[id] ?? id }

    func openDetail(_ id: String) async {
        let id = current(id)
        if details[id] == nil, var kept = disk.detail(id) {
            for entry in waiting { entry.change.apply(to: &kept) }
            details[id] = kept
            if items[id] == nil { items[id] = kept.item }
        }
        await loadDetail(id)
    }

    @discardableResult
    func loadDetail(_ id: String) async -> APIError? {
        do throws(APIError) {
            var detail = try await read { client async throws(APIError) in try await client.item(id) }
            disk.keep(detail)
            for entry in waiting { entry.change.apply(to: &detail) }
            details[id] = detail
            merge([detail.item])
            return nil
        } catch {
            return error
        }
    }

    // MARK: Changes

    /// Makes a change here at once, sends it when it can, and offers to take it back.
    func make(_ change: Change, saying text: String? = nil) {
        let before = (items: items, details: details, folders: folders, lists: lists, tags: tags)
        apply(change)
        let entry = Task { [lastAdd] in
            await lastAdd?.value
            return await outbox.add(change)
        }
        lastAdd = Task {
            _ = await entry.value
            await updateWaiting()
        }
        Task {
            await lastAdd?.value
            await send()
        }
        guard let text else { return }
        toast = Toast(text: text, undo: { [weak self] in
            guard let self else { return }
            // Only what this change touched goes back. The rest may have changed since.
            edits.note()
            var back: [String: Item?] = [:]
            for (id, old) in before.items where self.items[id] != old && self.touches(change, id) {
                self.items[id] = old
                back[id] = .some(old)
            }
            if let made = change.placeholder?.id { for id in [made, self.current(made)] { back[id] = .some(nil) } }
            let held = undone.hold(back)
            for (id, old) in before.details where self.touches(change, id) { self.details[id] = old }
            if let made = change.placeholder?.id { self.items[self.current(made)] = nil }
            switch change {
            case .makeFolder, .renameFolder, .moveFolder, .deleteFolder: self.folders = before.folders
            case .renameTag, .deleteTag: self.tags = before.tags
            default: break
            }
            for (query, old) in before.lists where self.lists[query] != nil { self.lists[query]!.ids = old.ids.map(self.current) }
            self.tidyLists()
            Task {
                await self.outbox.undo(entry.value.id)
                await self.updateWaiting()
                await self.send()
                self.undone.release(held)
                self.edits.note()
                await self.refresh()
            }
        }, made: change.placeholder?.id)
    }

    private func touches(_ change: Change, _ id: String) -> Bool {
        switch change {
        case .renameTag, .deleteTag, .deleteFolder: true
        default: change.mentions(id)
        }
    }

    private func apply(_ change: Change) {
        edits.note()
        for id in items.keys { change.apply(to: &items[id]!) }
        for id in details.keys { change.apply(to: &details[id]!) }
        change.apply(to: &folders)
        var moved: [String] = []
        switch change {
        case .update(let ids, _), .restore(let ids), .trash(let ids): moved = ids
        case .deleteForever(let ids): for id in ids { items[id] = nil }
        case .emptyTrash: items = items.filter { $0.value.state != .trashed }
        case .deleteFolder(let id):
            for key in items.keys where items[key]!.folderId == id { items[key]!.folderId = nil }
        case .renameTag(let name, let to):
            if let index = tags.firstIndex(where: { $0.name == name }) {
                if tags.contains(where: { $0.name == to }) { tags.remove(at: index) } else { tags[index].name = to }
            }
        case .deleteTag(let name): tags.removeAll { $0.name == name }
        default: break
        }
        if let item = change.placeholder {
            items[item.id] = item
            var detail = ItemDetail(item: item)
            detail.content = nil
            details[item.id] = detail
            moved = [item.id]
        }
        tidyLists(adding: moved)
        keepSoon(nil)
    }

    private func send() async {
        await outbox.flush(sender)
        await updateWaiting()
    }

    private func updateWaiting() async { waiting = await outbox.pending() }

    private func rename(_ old: String, to new: String) {
        renamed[old] = new
        if var item = items.removeValue(forKey: old) {
            item.id = new
            if items[new] == nil { items[new] = item }
        }
        if var detail = details.removeValue(forKey: old) {
            detail.item.id = new
            if details[new] == nil { details[new] = detail }
        }
        for query in lists.keys {
            guard let index = lists[query]!.ids.firstIndex(of: old) else { continue }
            if lists[query]!.ids.contains(new) { lists[query]!.ids.remove(at: index) } else { lists[query]!.ids[index] = new }
        }
        for index in folders.indices where folders[index].id == old { folders[index].id = new }
        for id in details.keys {
            for index in details[id]!.highlights.indices where details[id]!.highlights[index].id == old { details[id]!.highlights[index].id = new }
        }
    }

    func keepFile(_ file: URL) throws -> String { try outbox.keep(file) }
    func keepFile(_ data: Data) throws -> String { try outbox.keep(data) }

    func retry(_ entry: Outbox.Entry) async {
        await outbox.retry(entry.id)
        await sync()
    }
    func discard(_ entry: Outbox.Entry) async {
        await outbox.discard(entry.id)
        if let id = entry.change.placeholder?.id {
            items[id] = nil
            tidyLists()
        }
        await updateWaiting()
    }

    // MARK: Offline

    private func keepSoon(_ query: ItemQuery?) {
        if let query, Place.main.contains(query.place), query.isWhole { kept[query.key] = lists[query]?.ids.prefix(200).map { $0 } }
        keeping?.cancel()
        keeping = Task {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            keepNow()
        }
    }

    func keepNow() {
        guard !isStopped else { return }
        var library = Disk.Library()
        library.lists = kept
        let wanted = Set(kept.values.joined()).union(waiting.compactMap { $0.change.placeholder?.id })
        library.items = items.filter { wanted.contains($0.key) || disk.hasDetail($0.key) }
        library.folders = folders
        library.tags = tags
        disk.keep(library)
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// Keeps the 60 newest of Read later on the device, with their text.
    private func keepForOffline() async {
        let later = ItemQuery(place: .later)
        guard let page = try? await ask({ client async throws(APIError) in try await client.items(q: later.q, limit: 60) }) else { return }
        merge(page.items)
        kept[later.key] = page.items.map(\.id)
        let stale = page.items.filter { item in disk.detail(item.id).map { $0.item.updatedAt != item.updatedAt } ?? true }
        let client = client, disk = disk
        await withTaskGroup(of: Void.self) { group in
            for (index, item) in stale.enumerated() {
                if index >= 4 { await group.next() }
                group.addTask {
                    if let detail = try? await client.item(item.id) { disk.keep(detail) }
                    if let picture = item.picture { _ = await Pictures.shared.picture(picture, for: client, size: Picture.small) }
                }
            }
        }
        disk.trimDetails(keeping: Set(page.items.map(\.id)))
        Pictures.shared.trim()
        keepSoon(nil)
    }
}
