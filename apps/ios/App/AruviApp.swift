import AruviKit
import SwiftUI

@main struct AruviApp: App {
    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    @State private var session = Session()

    init() { Language.tellExtensions() }

    var body: some Scene {
        WindowGroup {
            RootView().environment(session).themed()
        }
        .commands { AppCommands() }
    }
}

private struct RootView: View {
    @Environment(Session.self) private var session

    var body: some View {
        if let store = session.store {
            MainView().environment(store).id(ObjectIdentifier(store))
        } else {
            SignInView()
        }
    }
}
