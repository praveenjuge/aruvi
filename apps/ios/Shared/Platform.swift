import AruviKit
import SwiftUI

// What an iPhone, an iPad and a Mac do differently, by what it's for.

#if os(macOS)
extension Color {
    /// Behind boxes and cards.
    static let page = Color(nsColor: shade(light: 0.95, dark: 0.12))
    static let card = Color(nsColor: shade(light: 1, dark: 0.18))
    static let paper = Color(nsColor: .textBackgroundColor)
    static let fill = Color(nsColor: .tertiarySystemFill)
    static let plain = Color(nsColor: .systemGray)

    /// A Mac has no colours for grey pages with white boxes, as an iPhone does.
    private static func shade(light: CGFloat, dark: CGFloat) -> NSColor {
        NSColor(name: nil) { NSColor(white: $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light, alpha: 1) }
    }
}

extension Image {
    init(platform image: PlatformImage) { self.init(nsImage: image) }
}
#else
extension Color {
    /// Behind boxes and cards.
    static let page = Color(.systemGroupedBackground)
    static let card = Color(.secondarySystemGroupedBackground)
    static let paper = Color(.systemBackground)
    static let fill = Color(.tertiarySystemFill)
    static let plain = Color(.systemGray)
}

extension Image {
    init(platform image: PlatformImage) { self.init(uiImage: image) }
}
#endif

extension Color {
    /// What's picked, in the sidebar and among pills. White is easy to read on it in light and dark, unlike on the tint.
    static let selected = Color("Selected")
}

enum Typing { case address, email }
enum PageTitle { case large, inlineLarge, small }

extension View {
    /// A Mac's window shows the title its own way.
    func pageTitle(_ title: PageTitle) -> some View {
        #if os(macOS)
        self
        #else
        toolbarTitleDisplayMode(title == .large ? .large : title == .inlineLarge ? .inlineLarge : .inline)
        #endif
    }

    /// For names, tags and searches, which nobody wants to start with a capital.
    func exactWords() -> some View {
        #if os(macOS)
        autocorrectionDisabled()
        #else
        textInputAutocapitalization(.never)
        #endif
    }

    /// The keyboard and the suggestions for what's typed.
    func keys(for typing: Typing) -> some View {
        #if os(macOS)
        textContentType(typing == .address ? .URL : .username)
        #else
        textContentType(typing == .address ? .URL : .username).keyboardType(typing == .address ? .URL : .emailAddress)
        #endif
    }

    /// A search field that's there without pulling the page down. On a Mac it's in the toolbar.
    func searchField(text: Binding<String>, isPresented: Binding<Bool>? = nil, prompt: Text) -> some View {
        #if os(macOS)
        let placement = SearchFieldPlacement.automatic
        #else
        let placement = SearchFieldPlacement.navigationBarDrawer(displayMode: .always)
        #endif
        return Group {
            if let isPresented { searchable(text: text, isPresented: isPresented, placement: placement, prompt: prompt) } else { searchable(text: text, placement: placement, prompt: prompt) }
        }
    }

    /// The search of a page that picks something. It may be in a popover on a Mac, which has no toolbar for it.
    func chooserSearch(text: Binding<String>, prompt: Text, submit: @escaping () -> Void = {}) -> some View {
        #if os(macOS)
        VStack(spacing: 0) {
            TextField("Search", text: text, prompt: prompt).labelsHidden().textFieldStyle(.roundedBorder).padding(12).onSubmit(submit)
            self
        }
        .frame(minWidth: 260, minHeight: 300)
        #else
        searchField(text: text, prompt: prompt).onSubmit(of: .search, submit)
        #endif
    }

    /// Covers everything. A Mac's window has no such thing, so there it's a big sheet.
    func wholeScreen(isPresented: Binding<Bool>, @ViewBuilder _ content: @escaping () -> some View) -> some View {
        #if os(macOS)
        sheet(isPresented: isPresented) { content().frame(minWidth: 800, minHeight: 600) }
        #else
        fullScreenCover(isPresented: isPresented, content: content)
        #endif
    }

    /// A sheet on a Mac is as big as what's in it, and a form doesn't say how big it is.
    func sheetSize() -> some View {
        #if os(macOS)
        frame(width: 460).frame(minHeight: 420, idealHeight: 520)
        #else
        self
        #endif
    }
}

/// A field in a form. A Mac puts its title on the left, and what's typed on the far right where it grows backwards.
struct FormField: View {
    let title: LocalizedStringKey
    @Binding var text: String
    var isSecret = false
    var axis = Axis.horizontal

    init(_ title: LocalizedStringKey, text: Binding<String>, isSecret: Bool = false, axis: Axis = .horizontal) { (self.title, _text, self.isSecret, self.axis) = (title, text, isSecret, axis) }

    var body: some View {
        Group { if isSecret { SecureField(title, text: $text, prompt: Text(title)) } else { TextField(title, text: $text, prompt: Text(title), axis: axis) } }
            .labelsHidden()
            .multilineTextAlignment(.leading)
    }
}

extension View {
    /// A button or menu that's a whole row, as an iPhone draws it. A Mac would put a small button in the row.
    func wholeRow() -> some View {
        #if os(macOS)
        frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect).menuStyle(.button).menuIndicator(.hidden).buttonStyle(.plain)
        #else
        self
        #endif
    }
}

var isVoiceOverOn: Bool {
    #if os(macOS)
    NSWorkspace.shared.isVoiceOverEnabled
    #else
    UIAccessibility.isVoiceOverRunning
    #endif
}

func copy(_ url: URL) {
    #if os(macOS)
    NSPasteboard.general.clearContents()
    NSPasteboard.general.writeObjects([url as NSURL])
    #else
    UIPasteboard.general.url = url
    #endif
}
