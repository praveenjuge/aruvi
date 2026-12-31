import SwiftUI

/// Light or dark, on this device only. The account's own theme is the web's.
enum Theme: String, CaseIterable {
    case system, light, dark
    static let key = "theme"

    var label: LocalizedStringKey {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }
    fileprivate var style: UIUserInterfaceStyle {
        switch self {
        case .system: .unspecified
        case .light: .light
        case .dark: .dark
        }
    }
}

extension View {
    /// Dresses the whole window, so sheets, menus and the keyboard follow too. `preferredColorScheme` leaves open sheets behind.
    func themed() -> some View { modifier(Themed()) }
}

private struct Themed: ViewModifier {
    @AppStorage(Theme.key) private var theme = Theme.system
    func body(content: Content) -> some View { content.background(WindowStyle(style: theme.style)) }
}

private struct WindowStyle: UIViewRepresentable {
    let style: UIUserInterfaceStyle

    final class Probe: UIView {
        var style = UIUserInterfaceStyle.unspecified { didSet { window?.overrideUserInterfaceStyle = style } }
        override func didMoveToWindow() { window?.overrideUserInterfaceStyle = style }
    }

    func makeUIView(context: Context) -> Probe { Probe() }
    func updateUIView(_ probe: Probe, context: Context) { probe.style = style }
}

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
}
