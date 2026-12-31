import AruviKit
import Foundation

/// The language Aruvi is in. It's the same choice as in the system's Settings, under Aruvi, so the two always agree.
enum Language {
    static let all = [("en", "English"), ("es", "Español"), ("de", "Deutsch"), ("fr", "Français"), ("pt", "Português"), ("ja", "日本語"), ("ta", "தமிழ்")]
    private static let key = "AppleLanguages"

    /// What was chosen here or in the system's Settings, and nothing when it follows the device.
    static var picked: String? {
        get { languages(of: Bundle.main.bundleIdentifier!).first.flatMap { match([$0]) } }
        set { if let newValue { UserDefaults.standard.set([newValue], forKey: key) } else { UserDefaults.standard.removeObject(forKey: key) } }
    }

    /// iOS reads the choice as the app opens, so a new one shows after that.
    static var needsReopening: Bool {
        let wanted = picked ?? match(languages(of: UserDefaults.globalDomain))
        return wanted != nil && wanted != Bundle.main.preferredLocalizations.first
    }

    private static func languages(of domain: String) -> [String] { UserDefaults.standard.persistentDomain(forName: domain)?[key] as? [String] ?? [] }
    private static func match(_ languages: [String]) -> String? {
        languages.isEmpty ? nil : Bundle.preferredLocalizations(from: all.map(\.0), forPreferences: languages).first
    }

    private static let shared = UserDefaults(suiteName: AccountStore.group)

    /// Tells the share sheet and the widget. They're apps of their own to iOS, and wouldn't know.
    static func tellExtensions() { shared?.set(Bundle.main.preferredLocalizations.first, forKey: "language") }
    /// The language for a share sheet or a widget to speak.
    static var spoken: Locale { Locale(identifier: shared?.string(forKey: "language") ?? Bundle.main.preferredLocalizations.first ?? "en") }
}

/// Words outside a view, in the language the app was told to use.
func say(_ words: LocalizedStringResource) -> String {
    var words = words
    words.locale = Language.spoken
    return String(localized: words)
}
