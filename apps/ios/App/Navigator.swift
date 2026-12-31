import AruviKit
import SwiftUI
#if !os(macOS)
import SafariServices
#endif

/// Where someone is in the app, one for each window.
@Observable final class Navigator {
    enum Tab: Hashable { case everything, explore, add, settings }
    enum Route: Hashable { case item(String), folders, tags, highlights, shuffle, activity, devices, storage, place(Place) }
    enum Sheet: Identifiable, Hashable {
        case signIn, add
        var id: Self { self }
    }

    var tab = Tab.everything
    private var paths: [Tab: [Route]] = [:]
    /// What's listed beside the sidebar, on iPad and Mac.
    private(set) var root = Route.place(.everything)
    /// The place whose search field should be typed in next.
    var searching: Place?
    /// What to look for there, when Siri or Shortcuts said.
    var words: String?
    var sheet: Sheet?
    var page: WebPage?
    /// The item that's open beside the list, on iPad and Mac. There's no column for it without one.
    var selected: String? { didSet { if let oldValue, selected == nil { last = oldValue } } }
    private var last: String?
    private(set) var isWide = false
    /// Whether an item fits beside the others. Without the room it takes their place, with a way back.
    private(set) var hasRoom = true
    static let readerWidth: (least: CGFloat, first: CGFloat) = (360, 450)
    static let listWidth: CGFloat = 280
    /// A Mac's settings are a window of their own, which only a view can open.
    var wantsSettings = false
    /// What's half typed on the Add page. It stays when someone goes elsewhere.
    let draft = Draft()

    @Observable final class Draft {
        var text = ""
        var folder: String?
        var tags: [String] = []

        func clear() { (text, folder, tags) = ("", nil, []) }
    }

    struct WebPage: Identifiable {
        let url: URL
        var id: URL { url }
    }

    func path(of tab: Tab) -> Binding<[Route]> { Binding { self.paths[tab] ?? [] } set: { self.paths[tab] = $0 } }

    /// Opens an item to read, or its page when there's no text to read.
    func open(_ item: Item) {
        if !item.isReadable, let url = item.webURL { visit(url) } else { openDetails(item.id) }
    }
    func openDetails(_ id: String) {
        if isWide, !hasRoom { makeRoom?() }
        if isWide, hasRoom { selected = id } else { push(.item(id)) }
    }
    /// Makes a Mac's window wider, when the screen has room for that.
    @ObservationIgnored var makeRoom: (() -> Void)?
    /// Picking what's open already closes it.
    func pick(_ id: String) { if selected == id { selected = nil } else { openDetails(id) } }
    /// Shows and hides the column, with the item it had.
    var isReading: Bool { get { selected != nil } set { selected = newValue ? selected ?? last : nil } }
    var canRead: Bool { selected != nil || last != nil }

    func add() {
        #if os(macOS)
        AddWindow.open?()
        #else
        if isWide { sheet = .add } else { tab = .add }
        #endif
    }
    func settings() {
        #if os(macOS)
        wantsSettings = true
        #else
        selected = nil
        tab = .settings
        #endif
    }
    func push(_ route: Route) { paths[tab, default: []].append(route) }

    /// Where someone is, to notice when they go elsewhere.
    var spot: [AnyHashable?] { [tab, paths[tab], selected] }

    func go(to place: Place) { go(to: .place(place)) }
    /// Everything has a tab of its own on iPhone, and the rest is in Explore.
    func go(to route: Route) {
        root = route
        (selected, last) = (nil, nil)
        tab = route == .place(.everything) ? .everything : .explore
        paths[tab] = isWide || tab == .everything ? [] : [route]
    }

    /// Searches the place that's open on iPad and Mac, or else everything.
    func search() {
        if isWide, tab == .explore, case .place(let place) = root { searching = place } else {
            if root != .place(.everything) || tab != .everything { go(to: .everything) }
            searching = .everything
        }
    }

    /// Keeps someone where they were when an iPad's window gets narrow or wide.
    func adapt(isWide wide: Bool) {
        guard wide != isWide else { return }
        isWide = wide
        if wide, tab == .add { (tab, sheet) = (.everything, .add) } else if !wide, sheet == .add { (tab, sheet) = (.add, nil) }
        if tab == .everything { root = .place(.everything) } else if tab == .explore, wide { go(to: paths[.explore]?.first ?? .place(.everything)) } else if tab == .explore { go(to: root) }
    }

    /// `room` is what's beside the sidebar, with or without an open item. The list's own width won't do: it changes when
    /// an item opens, which would send the item back and forth without end.
    func adapt(room: CGFloat) {
        let fits = room >= Self.readerWidth.least + Self.listWidth
        guard fits != hasRoom else { return }
        hasRoom = fits
        if !fits, let id = selected {
            selected = nil
            push(.item(id))
        } else if fits, isWide, case .item(let id) = paths[tab]?.last {
            paths[tab]?.removeLast()
            selected = id
        }
    }

    func visit(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        page = WebPage(url: url)
        #endif
    }

    /// `aruvi://item/<id>`, from the widget and from links between notes, and `aruvi://later` and the like.
    func open(_ url: URL) {
        guard url.scheme == ReaderText.itemScheme else { return }
        switch url.host() {
        case "item": openDetails(url.lastPathComponent)
        case "everything": go(to: .everything)
        case "later": go(to: .later)
        case "add": add()
        case "settings": settings()
        case "search":
            words = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "q" }?.value
            go(to: .everything)
            searching = .everything
        default: break
        }
    }
}

#if !os(macOS)
struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
#endif
