import SwiftUI

/// Where Siri, Shortcuts or the app's icon asked to go, until a window takes it there.
@Observable final class Doorway {
    static let shared = Doorway()
    var url: URL?
}

#if os(macOS)
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        guard AddWindow.open != nil else { return nil }
        let menu = NSMenu()
        menu.addItem(withTitle: String(localized: "Add"), action: #selector(add), keyEquivalent: "").target = self
        return menu
    }
    @objc private func add() {
        NSApp.activate()
        AddWindow.open?()
    }
}
#else
/// Only for what holding the app's icon offers, which SwiftUI has no way to hear about.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        application.shortcutItems = [
            item("add", String(localized: "Add"), .plus),
            item("search", String(localized: "Search"), .search),
            item("later", String(localized: "Read later"), .later)
        ]
        return true
    }

    private func item(_ host: String, _ title: String, _ icon: Icon) -> UIApplicationShortcutItem {
        UIApplicationShortcutItem(type: host, localizedTitle: title, localizedSubtitle: nil, icon: UIApplicationShortcutIcon(templateImageName: icon.name))
    }

    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let item = options.shortcutItem { Doorway.shared.take(item) }
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    final class SceneDelegate: NSObject, UIWindowSceneDelegate {
        func windowScene(_ scene: UIWindowScene, performActionFor item: UIApplicationShortcutItem) async -> Bool {
            Doorway.shared.take(item)
            return true
        }
    }
}

private extension Doorway {
    func take(_ item: UIApplicationShortcutItem) { url = URL(string: "aruvi://\(item.type)") }
}
#endif
