import AppIntents
import AruviKit

/// Saves without opening the app, the way the share sheet does.
struct SaveIntent: AppIntent {
    static let title: LocalizedStringResource = "Save to Aruvi"
    static let description = IntentDescription("Saves a link or a note to your library.")

    @Parameter(title: "Link or note") var text: String
    static var parameterSummary: some ParameterSummary { Summary("Save \(\.$text) to Aruvi") }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let account = AccountStore.load() else { throw Problem.signedOut }
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let link = Address.link(in: text)
        let outbox = Outbox(folder: Disk.shared.outbox)
        let entry = await outbox.add(link.map { .saveLink(id: newId(), url: $0) } ?? .saveNote(id: newId(), note: text))
        await outbox.flush(ServerSender(Client(account)))
        if let failure = await outbox.pending().first(where: { $0.id == entry.id })?.failure { throw Problem.refused(failure) }
        return .result(dialog: link == nil ? "Note saved" : "Link saved")
    }

    enum Problem: Error, CustomLocalizedStringResourceConvertible {
        case signedOut, refused(String)
        var localizedStringResource: LocalizedStringResource {
            switch self {
            case .signedOut: "Open Aruvi and sign in first."
            case .refused(let why): "Couldn't save: \(why)"
            }
        }
    }
}

struct SearchIntent: AppIntent {
    static let title: LocalizedStringResource = "Search Aruvi"
    static let description = IntentDescription("Finds things in your library.")
    static let openAppWhenRun = true

    @Parameter(title: "Words") var words: String?
    static var parameterSummary: some ParameterSummary { Summary("Search Aruvi for \(\.$words)") }

    @MainActor func perform() async throws -> some IntentResult {
        var parts = URLComponents(string: "aruvi://search")!
        if let words { parts.queryItems = [URLQueryItem(name: "q", value: words)] }
        Doorway.shared.url = parts.url
        return .result()
    }
}

struct ReadLaterIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Read Later"
    static let description = IntentDescription("Opens what you saved to read later.")
    static let openAppWhenRun = true

    @MainActor func perform() async throws -> some IntentResult {
        Doorway.shared.url = URL(string: "aruvi://later")
        return .result()
    }
}

struct AruviShortcuts: AppShortcutsProvider {
    // Shortcuts takes only the system's own symbols.
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: SaveIntent(), phrases: ["Save to \(.applicationName)", "Add to \(.applicationName)"], shortTitle: "Save", systemImageName: "plus")
        AppShortcut(intent: SearchIntent(), phrases: ["Search \(.applicationName)", "Search in \(.applicationName)"], shortTitle: "Search", systemImageName: "magnifyingglass")
        AppShortcut(intent: ReadLaterIntent(), phrases: ["Open Read Later in \(.applicationName)"], shortTitle: "Read later", systemImageName: "book")
    }
}
