import AruviKit
import SafariServices
import SwiftUI

/// Where someone is in the app, one for each window.
@Observable final class Navigator {
    enum Tab: Hashable { case everything, explore, add, settings }
    enum Route: Hashable { case item(String), folders, tags, highlights, shuffle, activity, devices, storage, place(Place) }
    enum Sheet: Identifiable, Hashable {
        case signIn
        var id: Self { self }
    }

    var tab = Tab.everything
    private var paths: [Tab: [Route]] = [:]
    /// What the second column lists, on iPad and Mac.
    private(set) var root = Route.place(.everything)
    /// The place whose search field should be typed in next.
    var searching: Place?
    /// What to look for there, when Siri or Shortcuts said.
    var words: String?
    var sheet: Sheet?
    var page: WebPage?
    /// The item in the last column, on iPad and Mac.
    var selected: String?
    private(set) var isWide = false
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
    func openDetails(_ id: String) { if isWide { selected = id } else { push(.item(id)) } }
    func push(_ route: Route) { paths[tab, default: []].append(route) }

    /// Where someone is, to notice when they go elsewhere.
    var spot: [AnyHashable?] { [tab, paths[tab], selected] }

    func go(to place: Place) { go(to: .place(place)) }
    /// Everything has a tab of its own on iPhone, and the rest is in Explore.
    func go(to route: Route) {
        root = route
        selected = nil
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
        if tab == .everything { root = .place(.everything) } else if tab == .explore, wide { go(to: paths[.explore]?.first ?? .place(.everything)) } else if tab == .explore { go(to: root) }
    }

    func visit(_ url: URL) {
        #if targetEnvironment(macCatalyst)
        UIApplication.shared.open(url)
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
        case "add": tab = .add
        case "search":
            words = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "q" }?.value
            go(to: .everything)
            searching = .everything
        default: break
        }
    }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
