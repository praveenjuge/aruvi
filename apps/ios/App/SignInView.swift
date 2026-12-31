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
    @FocusState private var isTyping: Bool

    struct Found: Hashable {
        var origin: URL
        var canRegister: Bool
        var emailWorks: Bool
        var isNew: Bool
        var name: String { origin.host().map { host in origin.port.map { "\(host):\($0)" } ?? host } ?? "" }
    }

    var body: some View {
        NavigationStack {
            SignInPage {
                Welcome()
                Fields(title: Text("Address"), problem: problem) {
                    TextField("Address", text: $address, prompt: Text(verbatim: "aruvi.example.com"))
                        .keys(for: .address)
                        .submitLabel(.go)
                        .onSubmit(check)
                        .focused($isTyping)
                        .accessibilityIdentifier("address")
                }
            } actions: {
                MainButton(title: "Continue", isBusy: isBusy, action: check).accessibilityIdentifier("continue").disabled(address.trimmingCharacters(in: .whitespaces).isEmpty)
                Link("Get Your Own Aruvi", destination: URL(string: "https://aruvi.praveenjuge.com")!).multilineTextAlignment(.center).foregroundStyle(.tint).frame(minHeight: rowHeight).buttonStyle(.plain)
                Link("Privacy", destination: URL(string: "https://aruvi.praveenjuge.com/privacy#apps")!).font(.footnote).foregroundStyle(.secondary).frame(minHeight: rowHeight).buttonStyle(.plain).accessibilityIdentifier("privacy")
            }
            .navigationDestination(item: $found) { PasswordView(found: $0, email: again?.email ?? session.lastEmail) }
        }
        #if os(macOS)
        .onAppear { isTyping = true }
        #endif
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
            if !type.isAccessibilitySize { Image("Icon").resizable().frame(width: iconSize, height: iconSize).padding(.bottom, iconSize == 56 ? 4 : 8).accessibilityHidden(true) }
            Text("Welcome to Aruvi").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            Text("Enter your Aruvi's address to sign in.").foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, topSpace)
    }
}

struct PasswordView: View {
    let found: SignInView.Found
    @State var email: String
    @Environment(Session.self) private var session
    @State private var password = ""
    @State private var problem: String?
    @State private var isBusy = false
    @FocusState private var focus: Field?
    private enum Field { case email, password }

    var body: some View {
        SignInPage {
            Fields(title: Text(verbatim: found.name), problem: problem) {
                EmailField(email: $email)
                    .submitLabel(.next)
                    .focused($focus, equals: .email)
                    .onSubmit { focus = .password }
                Divider()
                SecureField("Password", text: $password)
                    .textContentType(.password)
                    .submitLabel(.go)
                    .focused($focus, equals: .password)
                    .onSubmit(signIn)
                    .accessibilityIdentifier("password")
            }
            VStack(spacing: 0) {
                NavigationLink { EmailLinkView(kind: .reset, found: found, email: $email) } label: { link("Forgot Password?") }.accessibilityIdentifier("forgot")
                if found.canRegister { NavigationLink { EmailLinkView(kind: .register, found: found, email: $email) } label: { link("Create Account") }.accessibilityIdentifier("create") }
            }
            .buttonStyle(.plain)
            .foregroundStyle(.tint)
        } actions: {
            MainButton(title: "Sign In", isBusy: isBusy, action: signIn).disabled(email.isEmpty || password.isEmpty)
        }
        .navigationTitle("Sign In")
        .onAppear { focus = email.isEmpty ? .email : .password }
    }

    private func link(_ title: LocalizedStringKey) -> some View { Text(title).frame(maxWidth: .infinity, minHeight: rowHeight).contentShape(.rect) }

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
struct EmailLinkView: View {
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
                SignInPage {
                    Fields(title: Text(verbatim: found.name), hint: "We'll email you a link to choose a password.", problem: problem) {
                        EmailField(email: $email).submitLabel(.send).onSubmit(send)
                    }
                } actions: { MainButton(title: "Email Me a Link", isBusy: isBusy, action: send).disabled(email.isEmpty) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.page)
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
        TextField("Email", text: $email).keys(for: .email).accessibilityIdentifier("email")
    }
}

private struct Problem: View {
    let text: String?
    var body: some View {
        if let text {
            Text(verbatim: text).foregroundStyle(.red).accessibilityIdentifier("problem")
                .onAppear { AccessibilityNotification.Announcement(text).post() }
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
            #if !os(macOS)
            .foregroundStyle(isEnabled ? AnyShapeStyle(Color("OnAccent")) : AnyShapeStyle(.secondary))
            #endif
            .frame(maxWidth: .infinity)
        }
        #if os(macOS)
        .buttonStyle(MacMainButton())
        #else
        .buttonStyle(.glassProminent)
        .controlSize(.large)
        #endif
        .allowsHitTesting(!isBusy)
        .accessibilityIdentifier("go")
    }
}

#if os(macOS)
/// A Mac's own prominent button turns pale until it can be pressed, and then looks like another field.
private struct MacMainButton: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .fontWeight(.semibold)
            .foregroundStyle(.white)
            .frame(height: 38)
            .background(Color.selected, in: .capsule)
            .contentShape(.capsule)
            .opacity(isEnabled ? configuration.isPressed ? 0.8 : 1 : 0.45)
    }
}

private let rowHeight: CGFloat = 32
private let iconSize: CGFloat = 56
private let topSpace: CGFloat = 0
private let fieldHeight: CGFloat = 38
#else
private let rowHeight: CGFloat = 44
private let iconSize: CGFloat = 72
private let topSpace: CGFloat = 27
private let fieldHeight: CGFloat = 52
#endif

/// Fields in one white box, with what they're for above and what's wrong below. A form would lay these out another way on a Mac.
private struct Fields<Content: View>: View {
    let title: Text
    var hint: LocalizedStringKey?
    let problem: String?
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            title.font(.headline).foregroundStyle(.secondary).padding(.horizontal, 16).accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                Group(subviews: content) { fields in
                    ForEach(fields) { $0.frame(minHeight: $0.id == fields.first?.id || $0.id == fields.last?.id ? fieldHeight : 0) }
                }
            }
            .textFieldStyle(.plain)
            .padding(.horizontal, 16)
            .background(Color.card, in: .rect(cornerRadius: fieldHeight / 2))
            Group { if problem == nil, let hint { Text(hint).foregroundStyle(.secondary) } else { Problem(text: problem) } }
                .font(.footnote)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 16)
        }
    }
}

/// What to fill in, and what to do next. An iPhone has that at the bottom, near the thumb. With more room it's all one group in the middle.
private struct SignInPage<Content: View, Actions: View>: View {
    @ViewBuilder let content: Content
    @ViewBuilder let actions: Actions
    @Environment(\.dynamicTypeSize) private var type
    @State private var position = ScrollPosition()
    #if os(macOS)
    private let isCentred = true
    #else
    @Environment(\.horizontalSizeClass) private var width
    private var isCentred: Bool { width == .regular }
    #endif
    /// The largest text needs the whole screen, so there the buttons come after the fields.
    private var isBelow: Bool { !isCentred && !type.isAccessibilitySize }

    var body: some View {
        GeometryReader { page in
            ScrollView {
                VStack(spacing: isCentred ? 24 : 32) {
                    content
                    if !isBelow { buttons }
                }
                .frame(maxWidth: isCentred ? groupWidth : 560)
                .padding(.horizontal, 20)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: isCentred ? page.size.height : nil)
            }
            .scrollBounceBehavior(.basedOnSize)
            // On the smallest iPhone the keyboard leaves less than the page needs, and the button would cover half the field.
            .scrollPosition($position)
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentInsets.bottom } action: { if isBelow, $1 > $0 { withAnimation { position.scrollTo(edge: .bottom) } } }
            .safeAreaBar(edge: .bottom) { if isBelow { buttons.padding(.horizontal, 20).padding(.vertical, 8).frame(maxWidth: 560) } }
        }
        .exactWords()
        .autocorrectionDisabled()
        .background(Color.page.ignoresSafeArea())
    }

    #if os(macOS)
    private let groupWidth: CGFloat = 320
    #else
    private let groupWidth: CGFloat = 400
    #endif
    private var buttons: some View { VStack(spacing: 8) { actions }.frame(maxWidth: .infinity) }
}
