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
