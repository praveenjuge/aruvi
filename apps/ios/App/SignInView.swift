import AruviKit
import SwiftUI

/// Signing in: where the Aruvi is, then who.
struct SignInView: View {
    /// When a sign-in ended, only the same person can go on, so nobody else's changes get mixed in.
    var again: Account?
    @Environment(Session.self) private var session
    @State private var address = ""
    @State private var problem: String?
    @State private var isBusy = false
    @State private var found: Found?

    struct Found: Hashable {
        var origin: URL
        var canRegister: Bool
        var emailWorks: Bool
        var isNew: Bool
        var name: String { origin.host().map { host in origin.port.map { "\(host):\($0)" } ?? host } ?? "" }
    }

    var body: some View {
        NavigationStack {
            SignInForm {
                Section {
                    Welcome()
                }
                Section {
                    TextField("Address", text: $address, prompt: Text(verbatim: "aruvi.example.com"))
                        .textContentType(.URL)
                        .keyboardType(.URL)
                        .submitLabel(.go)
                        .onSubmit(check)
                        .accessibilityIdentifier("address")
                } header: {
                    Text("Address")
                } footer: {
                    Problem(text: problem)
                }
            } actions: {
                MainButton(title: "Continue", isBusy: isBusy, action: check).disabled(address.trimmingCharacters(in: .whitespaces).isEmpty)
                Link("Get Your Own Aruvi", destination: URL(string: "https://aruvi.praveenjuge.com")!).multilineTextAlignment(.center).frame(minHeight: 44).buttonStyle(.borderless)
            }
            .navigationDestination(item: $found) { PasswordView(found: $0, email: again?.email ?? session.lastEmail) }
        }
        .onAppear { if address.isEmpty { address = again?.origin.absoluteString ?? session.lastAddress } }
        .onChange(of: address) { problem = nil }
    }

    private func check() {
        guard !address.isEmpty, !isBusy else { return }
        guard let origin = Address.origin(of: address) else { return problem = String(localized: "That doesn't look like a web address.") }
        isBusy = true
        problem = nil
        Task {
            defer { isBusy = false }
            do throws(APIError) {
                let info = try await Client(origin: origin).hello()
                found = Found(origin: origin, canRegister: info.canRegister, emailWorks: info.emailWorks, isNew: info.registration == "admin")
            } catch {
                problem = error.text
            }
        }
    }
}

private struct Welcome: View {
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        VStack(spacing: 8) {
            if !type.isAccessibilitySize { Image("Icon").padding(.bottom, 8).accessibilityHidden(true) }
            Text("Welcome to Aruvi").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            Text("Enter your Aruvi's address to sign in.").foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
    }
}

private struct PasswordView: View {
    let found: SignInView.Found
    @State var email: String
    @Environment(Session.self) private var session
    @State private var password = ""
    @State private var problem: String?
    @State private var isBusy = false
    @FocusState private var focus: Field?
    private enum Field { case email, password }

    var body: some View {
        SignInForm {
            Section {
                EmailField(email: $email)
                    .submitLabel(.next)
                    .focused($focus, equals: .email)
                    .onSubmit { focus = .password }
                SecureField("Password", text: $password)
                    .textContentType(.password)
                    .submitLabel(.go)
                    .focused($focus, equals: .password)
                    .onSubmit(signIn)
                    .accessibilityIdentifier("password")
            } header: {
                Text(verbatim: found.name)
            } footer: {
                Problem(text: problem)
            }
            Section {
                NavigationLink("Forgot Password?") { EmailLinkView(kind: .reset, found: found, email: $email) }
                if found.canRegister { NavigationLink("Create Account") { EmailLinkView(kind: .register, found: found, email: $email) } }
            }
            .navigationLinkIndicatorVisibility(.hidden)
            .foregroundStyle(.tint)
            .frame(maxWidth: .infinity)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        } actions: {
            MainButton(title: "Sign In", isBusy: isBusy, action: signIn).disabled(email.isEmpty || password.isEmpty)
        }
        .navigationTitle("Sign In")
        .onAppear { focus = email.isEmpty ? .email : .password }
    }

    private func signIn() {
        guard !email.isEmpty, !password.isEmpty, !isBusy else { return }
        isBusy = true
        problem = nil
        Task {
            defer { isBusy = false }
            do throws(APIError) {
                try await session.signIn(to: found.origin, email: email.trimmingCharacters(in: .whitespaces).lowercased(), password: password)
            } catch {
                problem = error.text
                password = ""
            }
        }
    }
}

/// Asks for the email with a link to choose a password. The link opens in the browser, and signing in goes on here.
private struct EmailLinkView: View {
    enum Kind { case reset, register }
    let kind: Kind
    let found: SignInView.Found
    @Binding var email: String
    @Environment(\.dismiss) private var dismiss
    @State private var problem: String?
    @State private var isBusy = false
    @State private var isSent = false

    var body: some View {
        Group {
            if !found.emailWorks {
                ContentUnavailableView {
                    Label("Email Isn't Set Up", icon: .mail)
                } description: {
                    Text("This Aruvi can't send you a link. Ask the person who runs it.")
                } actions: {
                    if found.isNew { Link("Set Up Aruvi", destination: found.origin.appending(path: "setup")) }
                }
            } else if isSent {
                ContentUnavailableView {
                    Label("Check Your Email", icon: .mail)
                } description: {
                    Text("Open the link we sent to \(email), choose a password, then come back here to sign in.")
                } actions: {
                    Button("Sign In") { dismiss() }
                }
            } else {
                SignInForm {
                    Section {
                        EmailField(email: $email).submitLabel(.send).onSubmit(send)
                    } header: {
                        Text(verbatim: found.name)
                    } footer: {
                        if problem == nil { Text("We'll email you a link to choose a password.") } else { Problem(text: problem) }
                    }
                } actions: { MainButton(title: "Email Me a Link", isBusy: isBusy, action: send).disabled(email.isEmpty) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemGroupedBackground))
        .navigationTitle(kind == .reset ? "Forgot Password" : "Create Account")
    }

    private func send() {
        guard !email.isEmpty, !isBusy else { return }
        guard Address.looksLikeEmail(email) else { return problem = String(localized: "That doesn't look like an email address.") }
        isBusy = true
        problem = nil
        let address = email.trimmingCharacters(in: .whitespaces).lowercased()
        Task {
            defer { isBusy = false }
            let client = Client(origin: found.origin)
            do throws(APIError) {
                if kind == .reset { try await client.requestPasswordReset(email: address) } else { try await client.register(email: address) }
                email = address
                isSent = true
            } catch {
                problem = error.text
            }
        }
    }
}

private struct EmailField: View {
    @Binding var email: String
    var body: some View {
        TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress).accessibilityIdentifier("email")
    }
}

private struct Problem: View {
    let text: String?
    var body: some View {
        if let text {
            Text(verbatim: text).foregroundStyle(.red).accessibilityIdentifier("problem")
                .onAppear { UIAccessibility.post(notification: .announcement, argument: text) }
        }
    }
}

private struct MainButton: View {
    let title: LocalizedStringKey
    let isBusy: Bool
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            ZStack {
                Text(title).opacity(isBusy ? 0 : 1)
                if isBusy { ProgressView().tint(Color("OnAccent")) }
            }
            .foregroundStyle(isEnabled ? AnyShapeStyle(Color("OnAccent")) : AnyShapeStyle(.secondary))
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.glassProminent)
        .controlSize(.large)
        .allowsHitTesting(!isBusy)
        .accessibilityIdentifier("go")
    }
}

/// A form with what to do next at the bottom.
private struct SignInForm<Content: View, Actions: View>: View {
    @ViewBuilder let content: Content
    @ViewBuilder let actions: Actions
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        Form {
            content
            // The largest text needs the whole screen, so there they come after the fields.
            if type.isAccessibilitySize { Section { buttons.listRowBackground(Color.clear).listRowInsets(EdgeInsets()) } }
        }
        .formStyle(.grouped)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaBar(edge: .bottom) { if !type.isAccessibilitySize { buttons.padding(.horizontal, 20).padding(.vertical, 8) } }
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity)
        .background(Color(.systemGroupedBackground))
    }

    private var buttons: some View { VStack(spacing: 8) { actions }.frame(maxWidth: .infinity) }
}
