import AruviKit
import SwiftUI

#if os(macOS)
final class ShareViewController: NSViewController {
    override func loadView() {
        let saver = saver
        let host = NSHostingView(rootView: ShareView(saver: saver).frame(width: 420, height: 440))
        view = host
        Task { await saver.save(items) }
    }
}
#else
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let saver = saver
        let host = UIHostingController(rootView: ShareView(saver: saver))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        Task { await saver.save(items) }
    }
}
#endif

private extension ShareViewController {
    var items: [NSExtensionItem] { extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? [] }
    /// Nobody should have to press Save: it's saved by the time the sheet is up.
    var saver: Saver { Saver { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) } }
}

@Observable final class Saver {
    enum State: Equatable { case saving, saved(isSent: Bool), refused(String), signedOut, unloaded, nothing }
    private(set) var state = State.saving
    private(set) var title = ""
    private(set) var icon = Icon.link
    let library = Disk.shared.library()
    var folder: String? { didSet { if folder != oldValue { wants(Patch(folder: folder.map(Patch.Folder.id) ?? Patch.Folder.none)) } } }
    var tags: [String] = [] {
        didSet {
            let added = tags.filter { !oldValue.contains($0) }, removed = oldValue.filter { !tags.contains($0) }
            if !added.isEmpty || !removed.isEmpty { wants(Patch(addTags: added.isEmpty ? nil : added, removeTags: removed.isEmpty ? nil : removed)) }
        }
    }
    var note = ""

    private let account = AccountStore.load()
    private let outbox = Outbox(folder: Disk.shared.outbox)
    private var saves: [Outbox.Entry] = []
    private var sender: ServerSender?
    private var queue: Task<Void, Never>?
    private let close: () -> Void

    init(close: @escaping () -> Void) { self.close = close }

    func save(_ items: [NSExtensionItem]) async {
        guard let account else { return state = .signedOut }
        let shared = await Shared.read(items)
        guard !shared.isEmpty else { return state = .nothing }
        for one in shared {
            let id = newId()
            let change: Change
            switch one {
            case .unloaded: return state = .unloaded
            case .link(let url, let name, let html):
                change = .saveLink(id: id, url: url, html: html)
                title = name ?? url
            case .note(let text):
                change = .saveNote(id: id, note: text)
                title = text
                icon = .note
            case .file(let ready, let name):
                guard let file = try? outbox.keep(ready.data) else { continue }
                change = .saveFile(id: id, file: file, name: name, mime: ready.mime)
                title = shared.count == 1 ? name : say( "\(shared.count) files")
                icon = ready.mime == "application/pdf" ? .pdf : .image
            }
            saves.append(await outbox.add(change))
        }
        // It's on the device now, whatever happens to the connection.
        state = .saved(isSent: false)
        Task { await watch() }
        await send(ServerSender(Client(account)))
    }

    private func send(_ sender: ServerSender) async {
        self.sender = sender
        let isSent = await outbox.flush(sender)
        let ids = Set(saves.map(\.id))
        if let failure = await outbox.pending().first(where: { ids.contains($0.id) })?.failure {
            state = .refused(failure.isEmpty ? say( "Something went wrong. Please try again.") : failure)
        } else if state != .signedOut {
            state = .saved(isSent: isSent)
        }
    }

    /// The notes that what was shared already had, when it was in the library before.
    private var notes: [String: String] = [:]

    private func watch() async {
        for await event in outbox.events {
            switch event {
            case .sent(let entry, let outcome): if let made = entry.change.newId, let item = outcome.item { notes[made] = item.note }
            case .signedOut: state = .signedOut
            case .refused: break
            }
        }
    }

    /// A folder, a tag or a note is one more change, made to what's already saved.
    private func wants(_ patch: Patch) {
        let ids = saves.compactMap(\.change.newId)
        guard !ids.isEmpty else { return }
        queue = Task { [queue] in
            await queue?.value
            for id in ids { await outbox.add(.update(ids: [id], patch)) }
            if let sender { await outbox.flush(sender) }
        }
    }

    func makeFolder(_ name: String) {
        let id = newId()
        made.append(Folder(id: id, name: name))
        queue = Task { [queue] in
            await queue?.value
            await outbox.add(.makeFolder(id: id, name: name, parent: nil, query: nil))
        }
        folder = id
    }
    private(set) var made: [Folder] = []
    var folders: [Folder] { library.folders + made }

    func undo() {
        queue = Task { [queue] in
            await queue?.value
            for save in saves { await outbox.undo(save.id) }
            if let sender { await outbox.flush(sender) }
            close()
        }
    }

    func done() {
        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty {
            let before = saves.compactMap { $0.change.newId.flatMap { notes[$0] } }.first ?? ""
            wants(Patch(note: before.isEmpty ? text : "\(before)\n\n\(text)"))
        }
        Task {
            await queue?.value
            close()
        }
    }
}

struct ShareView: View {
    @Bindable var saver: Saver

    var body: some View {
        NavigationStack {
            Form {
                switch saver.state {
                case .saving: ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
                case .saved: saved
                case .refused(let why): message("Couldn't save", why: why, icon: .info)
                case .signedOut: message("Sign in first", why: say( "Open Aruvi and sign in, then share this again."), icon: .user)
                case .unloaded: message("Still loading", why: say( "Share it again when the page is there."), icon: .info)
                case .nothing: message("Nothing to save", why: say( "Aruvi keeps links, notes, images and PDFs."), icon: .info)
                }
            }
            .boxes()
            .navigationTitle("Aruvi")
            .pageTitle(.small)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button { saver.done() } label: { Label("Done", icon: .check) }.accessibilityIdentifier("done") }
                if case .saved = saver.state { ToolbarItem(placement: .cancellationAction) { Button("Undo") { saver.undo() }.accessibilityIdentifier("undo") } }
            }
        }
        .tint(Color("AccentColor"))
        .environment(\.locale, Language.spoken)
    }

    @ViewBuilder private var saved: some View {
        Section {
            Label {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: saver.title).font(.headline).lineLimit(2)
                    Text(saver.state == .saved(isSent: true) ? LocalizedStringResource("just.saved", defaultValue: "Saved") : "Saved on this device").font(.subheadline).foregroundStyle(.secondary)
                }
            } icon: { IconImage(saver.icon).foregroundStyle(.tint) }
        }
        Section {
            NavigationLink {
                FolderChooser(folders: saver.folders, selected: saver.folder, make: { saver.makeFolder($0) }) { saver.folder = $0 }
            } label: {
                LabeledContent { Text(verbatim: saver.folder.map { saver.folders.path(of: $0) } ?? say( "None")) } label: { Label("Folder", icon: .folder) }
            }
            NavigationLink { TagChooser(known: saver.library.tags.map(\.name), tags: $saver.tags) } label: {
                LabeledContent { Text(verbatim: saver.tags.isEmpty ? say( "None") : saver.tags.formatted(.list(type: .and, width: .narrow))) } label: { Label("Tags", icon: .tag) }
            }
        }
        if saver.icon != .note {
            Section("Note") { FormField("Add a note", text: $saver.note, axis: .vertical).lineLimit(2...6) }
        }
    }

    private func message(_ title: LocalizedStringKey, why: String, icon: SymbolIcon) -> some View {
        ContentUnavailableView { Label(title, icon: icon) } description: { Text(verbatim: why) }.listRowBackground(Color.clear)
    }
}
