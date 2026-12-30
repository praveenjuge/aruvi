import AruviKit
import SwiftUI

struct SettingsView: View {
    @Environment(Store.self) private var store
    @Environment(Session.self) private var session
    @State private var isSigningOut = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Account") {
                    LabeledContent { Text(verbatim: store.account.email) } label: { Label("Email", icon: .user) }
                    LabeledContent { Text(verbatim: store.account.origin.host() ?? "") } label: { Label("Address", icon: .server) }
                }
                if !store.failures.isEmpty {
                    Section("Couldn't save") {
                        ForEach(store.failures) { entry in
                            VStack(alignment: .leading, spacing: 8) {
                                Text(verbatim: entry.change.placeholder?.shownTitle ?? "")
                                Text(verbatim: entry.failure ?? "").font(.footnote).foregroundStyle(.red)
                                HStack {
                                    Button("Try again") { Task { await store.retry(entry) } }
                                    Button("Remove", role: .destructive) { Task { await store.discard(entry) } }
                                }
                                .buttonStyle(.bordered)
                            }
                        }
                    }
                }
                Section {
                    web("Rules and feeds", icon: .sliders, path: "settings/automation")
                    web("Connections", icon: .link, path: "settings/connections")
                    web("Import and export", icon: .everything, path: "settings/data")
                    web("Activity", icon: .clock, path: "settings/activity")
                    web("All settings", icon: .settings, path: "settings/account")
                } header: { Text("On the web") } footer: { Text("These open your Aruvi in the browser.") }
                Section {
                    Button("Sign out", icon: .logout) { isSigningOut = true }
                        .accessibilityIdentifier("sign-out")
                        .confirmationDialog("Sign out?", isPresented: $isSigningOut, titleVisibility: .visible) {
                            Button("Sign out", role: .destructive) { Task { await session.signOut() } }
                        } message: {
                            if store.waiting.isEmpty { Text("Everything kept on this device goes. Your library stays on your Aruvi.") } else {
                                Text("\(store.waiting.count) changes haven't been sent yet, and would be lost.")
                            }
                        }
                    NavigationLink { DeleteAccountView() } label: { Label("Delete account", icon: .trash).foregroundStyle(.red) }
                } footer: {
                    Text("Aruvi \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")").frame(maxWidth: .infinity).padding(.top, 12)
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { DoneButton() } }
        }
    }

    private func web(_ title: LocalizedStringKey, icon: SymbolIcon, path: String) -> some View {
        // The browser has a sign-in of its own, so it goes there and not into this app's web page.
        Button { UIApplication.shared.open(store.account.origin.appending(path: path)) } label: {
            HStack {
                Label(title, icon: icon).foregroundStyle(Color.primary)
                Spacer()
                IconImage(.external).foregroundStyle(.tertiary).accessibilityHidden(true)
            }
        }
        .accessibilityHint("Opens in your browser")
    }
}

private struct DeleteAccountView: View {
    @Environment(Session.self) private var session
    @State private var password = ""
    @State private var problem: String?
    @State private var isBusy = false

    var body: some View {
        Form {
            Section {
                SecureField("Password", text: $password).textContentType(.password)
            } header: {
                Text("Your account and library go for good. Enter your password to confirm.").textCase(nil).font(.body).foregroundStyle(Color.primary).padding(.bottom, 8)
            } footer: { if let problem { Text(verbatim: problem).foregroundStyle(.red) } }
            Button("Delete forever", role: .destructive) {
                isBusy = true
                problem = nil
                Task {
                    defer { isBusy = false }
                    do throws(APIError) { try await session.deleteAccount(password: password) } catch { problem = error.text }
                }
            }
            .disabled(password.isEmpty || isBusy)
        }
        .navigationTitle("Delete account")
        .navigationBarTitleDisplayMode(.inline)
    }
}
