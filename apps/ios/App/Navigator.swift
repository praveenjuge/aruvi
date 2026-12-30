import AruviKit
import SafariServices
import SwiftUI

/// Where someone is in the app, one for each window.
@Observable final class Navigator {
    enum Tab: Hashable { case library, add, search }
    enum Route: Hashable { case item(String), folders, tags, place(Place) }
    enum Sheet: Identifiable, Hashable {
        case add(AddStart), settings, signIn
        var id: Self { self }
    }
    enum AddStart: Hashable { case empty, link(String) }

    var tab = Tab.library
    var place: Place? = .everything
    var path: [Route] = []
    var searchPath: [Route] = []
    var sheet: Sheet?
    var page: WebPage?
    /// The item in the second pane, on iPad and Mac.
    var selected: String?
    var isWide = false

    struct WebPage: Identifiable {
        let url: URL
        var id: URL { url }
    }

    /// Opens an item to read, or its page when there's no text to read.
    func open(_ item: Item) {
        if !item.isReadable, let url = item.webURL { visit(url) } else { openDetails(item.id) }
    }
    func openDetails(_ id: String) {
        if isWide { selected = id } else if tab == .search { searchPath.append(.item(id)) } else { path.append(.item(id)) }
    }
    func go(to place: Place) {
        tab = .library
        path = []
        selected = nil
        self.place = place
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
        case "later": go(to: .later)
        case "add": sheet = .add(.empty)
        case "search": tab = .search
        default: break
        }
    }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
