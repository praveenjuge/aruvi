import AruviKit
import SwiftUI
import WidgetKit

/// Who is signed in, if anyone.
@Observable final class Session {
    private(set) var store: Store?
    /// The address and email to start signing in with.
    var lastAddress: String { UserDefaults.standard.string(forKey: "address") ?? "" }
    var lastEmail: String { UserDefaults.standard.string(forKey: "email") ?? "" }

    init() {
        #if DEBUG
        if ProcessInfo.processInfo.environment["ARUVI_RESET"] == "1" {
            wipe()
            UserDefaults.standard.removePersistentDomain(forName: Bundle.main.bundleIdentifier!)
        }
        #endif
        // Deleting an app leaves its Keychain, and someone who installs it again expects to start afresh.
        if !UserDefaults.standard.bool(forKey: "installed") {
            AccountStore.clear()
            UserDefaults.standard.set(true, forKey: "installed")
        }
        if let account = AccountStore.load() { store = Store(account) }
    }

    func signIn(to origin: URL, email: String, password: String) async throws(APIError) {
        let account = try await Client(origin: origin).signIn(email: email, password: password)
        // What's on the device belongs to one person at one Aruvi.
        if let old = store?.account, old.origin != account.origin || old.email != account.email { Disk.shared.wipe() }
        guard AccountStore.save(account) else { throw .refused(status: 0, message: "", code: nil) }
        UserDefaults.standard.set(origin.absoluteString, forKey: "address")
        UserDefaults.standard.set(email, forKey: "email")
        open(account)
    }

    func open(_ account: Account) { store = Store(account) }

    func signOut() async {
        let client = store?.client
        wipe()
        try? await client?.signOut()
    }

    func deleteAccount(password: String) async throws(APIError) {
        try await store?.client.deleteAccount(password: password)
        UserDefaults.standard.removeObject(forKey: "email")
        wipe()
    }

    private func wipe() {
        store?.stop()
        AccountStore.clear()
        Disk.shared.wipe()
        UserDefaults.standard.removeObject(forKey: RecentSearches.key)
        #if os(macOS)
        AddWindow.Draft.forget()
        #endif
        store = nil
        Task { await Pictures.shared.forgetAll() }
        WidgetCenter.shared.reloadAllTimelines()
    }
}
