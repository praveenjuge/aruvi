import AruviKit
import SwiftUI

@main struct AruviApp: App {
    @State private var session = Session()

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
