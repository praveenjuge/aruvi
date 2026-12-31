import AruviKit
import SwiftUI

struct SettingsView: View {
    @Environment(Store.self) private var store
    @Environment(Session.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var isSigningOut = false
    @State private var language = Language.picked
    @AppStorage(Theme.key) private var theme = Theme.system

    var body: some View {
        Form {
            Section {
                LabeledContent { Text(verbatim: store.account.email) } label: { Label("Email", icon: .user) }
                LabeledContent { Text(verbatim: store.account.origin.host() ?? "") } label: { Label("Address", icon: .site) }
            }
            Section {
                Picker(selection: $theme) { ForEach(Theme.allCases, id: \.self) { Text($0.label) } } label: { Label("Theme", icon: .theme) }
                    .accessibilityIdentifier("theme")
                Picker(selection: $language) {
                    Text("Same as the device").tag(String?.none)
                    ForEach(Language.all, id: \.0) { Text(verbatim: $1).tag(String?.some($0)) }
                } label: { Label("Language", icon: .language) }
                .accessibilityIdentifier("language")
                .onChange(of: language) { Language.picked = language }
            } footer: {
                if language != nil && language != "en" || Language.needsReopening {
                    VStack(alignment: .leading, spacing: 4) {
                        if Language.needsReopening { Text("Close Aruvi and open it again to change the language.").foregroundStyle(Color.primary) }
                        if let language, language != "en" { Text("Machine-translated, so some words may be off.") }
                    }
                }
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
                NavigationLink(value: Navigator.Route.devices) { Label("Devices", icon: .device) }
                NavigationLink(value: Navigator.Route.storage) {
                    LabeledContent { if let usage = store.storage?.usage { Text(verbatim: usage.total.asSize) } } label: { Label("Storage", icon: .storage) }
                }
            }
            Section {
                Button("Sign out", icon: .logout) { isSigningOut = true }
                    .wholeRow()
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
        .boxes()
        .navigationTitle("Settings")
        .pageTitle(navigator.isWide ? .small : .inlineLarge)
        .task { await store.loadStorage() }
    }
}

/// Everywhere someone is signed in, to end what they don't recognize.
struct DevicesView: View {
    @Environment(Store.self) private var store
    @State private var devices: [Device]?
    @State private var problem: String?

    var body: some View {
        List {
            Section {
                ForEach(devices ?? []) { device in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: device.device)
                            Group {
                                if device.current { Text("This device") } else { Text("Active \(Date(millis: device.lastActiveAt), format: .relative(presentation: .named))") }
                            }
                            .font(.subheadline).foregroundStyle(.secondary)
                        }
                        #if os(macOS)
                        // Nobody would look for a swipe here.
                        Spacer()
                        if !device.current { Button("Sign out") { signOut(device) } }
                        #endif
                    }
                    .swipeActions { if !device.current { Button("Sign out", icon: .logout) { signOut(device) }.tint(.red) } }
                    .contextMenu { if !device.current { Button("Sign out", icon: .logout, role: .destructive) { signOut(device) }.inMenu() } }
                }
            } footer: { if devices != nil { Text("Sign out anything you don't recognize.") } }
        }
        .overlay {
            if let problem { ContentUnavailableView { Label("Something went wrong", icon: .offline) } description: { Text(verbatim: problem) } } else if devices == nil { ProgressView() }
        }
        .boxes()
        .navigationTitle("Devices")
        .pageTitle(.small)
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        do throws(APIError) {
            devices = try await store.client.devices().sorted { ($0.current ? 1 : 0, $0.lastActiveAt) > ($1.current ? 1 : 0, $1.lastActiveAt) }
            problem = nil
        } catch { if devices == nil { problem = error.text } }
    }
    private func signOut(_ device: Device) {
        Task {
            do throws(APIError) {
                try await store.client.signOut(device: device.id)
                devices?.removeAll { $0.id == device.id }
            } catch { store.toast = .init(text: error.text) }
        }
    }
}

struct DeleteAccountView: View {
    @Environment(Session.self) private var session
    @State private var password = ""
    @State private var problem: String?
    @State private var isBusy = false

    var body: some View {
        Form {
            Section {
                FormField("Password", text: $password, isSecret: true).textContentType(.password)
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
            .wholeRow()
            .disabled(password.isEmpty || isBusy)
        }
        .boxes()
        .navigationTitle("Delete account")
        .pageTitle(.small)
    }
}
