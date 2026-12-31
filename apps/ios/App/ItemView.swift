import AruviKit
import PDFKit
import SwiftUI

/// One item: its text to read, or its image or PDF.
struct ItemView: View {
    let id: String
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var pictures: [String: PlatformImage] = [:]
    @State private var problem: APIError?
    @State private var filing: ItemMenu.Filing?
    @State private var showsDetails = false
    @State private var isEditing = false
    @State private var noting: Noting?

    struct Noting: Identifiable {
        var id: String
        var quote: String
        var prefix = ""
        var note = ""
        var isNew = false
    }

    private var current: String { store.current(id) }
    private var detail: ItemDetail? { store.details[current] }
    private var item: Item? { detail?.item ?? store.items[current] }

    var body: some View {
        Group {
            if let item {
                content(item)
                    .toolbar { toolbar(item) }
                    .sheet(isPresented: $showsDetails) { DetailsView(id: current) }
                    .sheet(isPresented: $isEditing) { NoteEditor(item: item) }
            } else if problem == nil {
                ProgressView()
            } else {
                ContentUnavailableView { Label(problem == .offline ? "You're offline" : "This item isn't in your library", icon: problem == .offline ? .offline : .info) } description: {
                    if problem == .offline { Text("Read later and items you've opened are here when you're offline.") }
                }
            }
        }
        .pageTitle(.small)
        #if os(macOS)
        // The column would let the desktop's colours through, which is hard to read on.
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.paper.ignoresSafeArea())
        .navigationTitle(isBeside ? "" : item?.shownTitle ?? "")
        #else
        .toolbarVisibility(.hidden, for: .tabBar)
        .frame(maxWidth: isBeside ? .infinity : nil, maxHeight: isBeside ? .infinity : nil)
        .background { if isBeside { Color.paper.ignoresSafeArea() } }
        #endif
        .filing($filing)
        .sheet(item: $noting) { HighlightNote(noting: $0, item: current) }
        .task(id: current) {
            await store.openDetail(current)
            if detail == nil { problem = await store.loadDetail(current) }
        }
        .task(id: markdown) { await loadPictures() }
    }

    private var markdown: String? { item?.type == .note ? item?.note : detail?.content }

    @ViewBuilder private func content(_ item: Item) -> some View {
        if item.type == .pdf, let file = item.file {
            FileView(file: file)
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    header(item)
                    if item.type == .image, let picture = item.picture { ZoomablePicture(address: picture, title: item.shownTitle) }
                    text(item)
                }
                .frame(maxWidth: 680, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func header(_ item: Item) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(verbatim: item.shownTitle).font(.title.bold()).textSelection(.enabled).accessibilityAddTraits(.isHeader)
            ItemMeta(item: item)
            if item.type == .link, let cover = item.picture {
                Picture(address: cover).aspectRatio(16 / 9, contentMode: .fit).background(.quaternary).clipShape(.rect(cornerRadius: 16)).padding(.top, 6)
            }
        }
        .padding(.bottom, 4)
    }

    @ViewBuilder private func text(_ item: Item) -> some View {
        if let markdown, !markdown.isEmpty {
            ReaderTextView(
                markdown: markdown, links: detail?.links ?? [], highlights: detail?.highlights ?? [], pictures: pictures,
                onHighlight: item.type == .note ? nil : { quote, prefix, withNote in
                    if withNote { noting = Noting(id: newId(), quote: quote, prefix: prefix, isNew: true) } else { store.highlight(current, quote: quote, prefix: prefix) }
                },
                onTap: { id in
                    if let highlight = detail?.highlights.first(where: { $0.id == id }) { noting = Noting(id: id, quote: highlight.quote, note: highlight.note) }
                }
            )
        } else if detail == nil, problem == nil {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        } else if item.type == .link {
            ContentUnavailableView {
                Label(item.fetchStatus == "pending" ? "Fetching the page" : "No text to read here", icon: item.fetchStatus == "pending" ? .clock : .link)
            } description: {
                if store.isOffline { Text("You're offline") }
            } actions: {
                if let url = item.webURL { Button("Open original") { navigator.visit(url) } }
            }
        }
    }

    /// Whether it's in the column beside the list, and not over it.
    private var isBeside: Bool { navigator.selected == id }

    @ToolbarContentBuilder private func toolbar(_ item: Item) -> some ToolbarContent {
        if isBeside {
            ToolbarItem(placement: closePlace) {
                Button("Close", icon: .x) { navigator.selected = nil }.keyboardShortcut(.cancelAction).accessibilityIdentifier("close-item")
            }
        }
        #if os(macOS)
        ToolbarItemGroup(placement: .primaryAction) {
            later(item)
            archive(item)
            more(item)
        }
        #else
        ToolbarItemGroup(placement: .primaryAction) { more(item) }
        ToolbarItemGroup(placement: .bottomBar) {
            archive(item)
            later(item)
            details
        }
        if let url = item.webURL {
            ToolbarSpacer(.flexible, placement: .bottomBar)
            ToolbarItem(placement: .bottomBar) { Button("Open original", icon: .external) { navigator.visit(url) }.accessibilityIdentifier("original") }
        }
        #endif
    }

    private var closePlace: ToolbarItemPlacement {
        #if os(macOS)
        .primaryAction
        #else
        .cancellationAction
        #endif
    }

    private func archive(_ item: Item) -> some View {
        Button(item.state == .archived ? "Unarchive" : "Archive", icon: item.state == .archived ? .unarchive : .archive) {
            store.toggleArchive(item)
            if !isBeside { dismiss() }
        }
    }
    private func later(_ item: Item) -> some View {
        Button(item.readLaterAt == nil ? "Read later" : "Mark read", icon: item.readLaterAt == nil ? .later : .read) { store.toggleLater(item) }
    }
    private var details: some View { Button("Details", icon: .info) { showsDetails = true }.accessibilityIdentifier("details") }

    @ViewBuilder private func more(_ item: Item) -> some View {
        #if os(macOS)
        // The column is narrow, and buttons that don't fit end up behind two arrows.
        if let url = item.webURL { ShareLink(item: url) { Label("Share", icon: .share) } }
        Menu { Group {
            if item.type == .note { Button("Edit", icon: .pencil) { isEditing = true } }
            details
            ItemMenu(item: item, showsOpen: false, filing: $filing)
        }.inMenu() } label: { Label("Item actions", icon: .ellipsis) }.menuIndicator(.hidden).accessibilityIdentifier("actions")
        #else
        if item.type == .note { Button("Edit", icon: .pencil) { isEditing = true } }
        if let url = item.webURL { ShareLink(item: url) { Label("Share", icon: .share) } }
        Menu { ItemMenu(item: item, showsOpen: false, filing: $filing).inMenu() } label: { Label("Item actions", icon: .ellipsis) }.accessibilityIdentifier("actions")
        #endif
    }

    private func loadPictures() async {
        guard let markdown else { return }
        // They come in together, so the text moves once and not with each of them.
        let client = store.client
        let found = await withTaskGroup(of: (String, PlatformImage?).self) { group in
            for address in ReaderText.pictures(in: markdown).prefix(40) { group.addTask { (address, await Pictures.shared.picture(address, for: client, size: 1600)) } }
            var found: [String: PlatformImage] = [:]
            for await (address, image) in group { found[address] = image }
            return found
        }
        if !found.isEmpty { pictures = found }
    }
}

/// An image that opens to the whole screen, to look at closely.
private struct ZoomablePicture: View {
    let address: String
    let title: String
    @State private var isOpen = false
    @State private var scale = 1.0
    @GestureState private var pinch = 1.0

    var body: some View {
        Button { isOpen = true } label: {
            Picture(address: address, size: Picture.large, fits: true).aspectRatio(1, contentMode: .fit).background(.quaternary.opacity(0.4)).clipShape(.rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .wholeScreen(isPresented: $isOpen) {
            NavigationStack {
                GeometryReader { frame in
                    ScrollView([.horizontal, .vertical]) {
                        Picture(address: address, size: Picture.large, fits: true)
                            .frame(width: frame.size.width * max(1, scale * pinch), height: frame.size.height * max(1, scale * pinch))
                    }
                    .gesture(MagnifyGesture().updating($pinch) { value, state, _ in state = value.magnification }.onEnded { scale = min(5, max(1, scale * $0.magnification)) })
                    .onTapGesture(count: 2) { withAnimation { scale = scale > 1 ? 1 : 2.5 } }
                }
                .background(.black)
                .toolbar { ToolbarItem(placement: .confirmationAction) { DoneButton() } }
            }
        }
    }
}

struct FileView: View {
    let file: ItemFile
    @Environment(Store.self) private var store
    @State private var document: PDFDocument?
    @State private var problem: APIError?
    @State private var isBroken = false

    var body: some View {
        Group {
            if let document {
                PDFKitView(document: document).ignoresSafeArea(edges: .bottom)
            } else if isBroken || problem != nil {
                ContentUnavailableView { Label("Couldn't open this PDF", icon: .pdf) } description: { if let problem { Text(verbatim: problem.text) } }
            } else {
                ProgressView()
            }
        }
        .task {
            do throws(APIError) { document = PDFDocument(data: try await store.client.picture("/api/v1/files/\(file.id)")) } catch { problem = error }
            isBroken = document == nil
        }
    }

    struct PDFKitView {
        let document: PDFDocument
        func make() -> PDFView {
            let view = PDFView()
            view.autoScales = true
            view.document = document
            return view
        }
    }
}

#if os(macOS)
extension FileView.PDFKitView: NSViewRepresentable {
    func makeNSView(context: Context) -> PDFView { make() }
    func updateNSView(_ view: PDFView, context: Context) {}
}
#else
extension FileView.PDFKitView: UIViewRepresentable {
    func makeUIView(context: Context) -> PDFView { make() }
    func updateUIView(_ view: PDFView, context: Context) {}
}
#endif

private struct HighlightNote: View {
    @State var noting: ItemView.Noting
    let item: String
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section { Text(verbatim: noting.quote).foregroundStyle(.secondary).lineLimit(6) }
                Section("Note") { FormField("Why it matters…", text: $noting.note, axis: .vertical).lineLimit(3...10).accessibilityIdentifier("highlight-note") }
                if !noting.isNew {
                    Button("Remove highlight", icon: .trash, role: .destructive) {
                        store.make(.removeHighlight(id: noting.id, item: item), saying: String(localized: "Highlight removed"))
                        dismiss()
                    }
                }
            }
            .boxes()
            .navigationTitle("Highlight")
            .pageTitle(.small)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Label("Cancel", icon: .x) } }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        if noting.isNew { store.highlight(item, quote: noting.quote, prefix: noting.prefix, note: noting.note) } else { store.make(.noteHighlight(id: noting.id, item: item, note: noting.note)) }
                        dismiss()
                    } label: { Label("Save", icon: .check) }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// Writes a note, or the note on any other item.
struct NoteEditor: View {
    let item: Item
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var note = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                TextField("Title", text: $title, axis: .vertical).font(.title2.bold()).padding(.horizontal, 21).padding(.vertical, 12)
                TextEditor(text: $note).focused($isFocused).padding(.horizontal, 16).accessibilityLabel("Note")
            }
            .navigationTitle(item.type == .note ? "Edit" : "Note")
            .pageTitle(.small)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Label("Cancel", icon: .x) } }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        var patch = Patch()
                        if title != item.title { patch.title = title }
                        if note != item.note { patch.note = note }
                        if patch != Patch() { store.make(.update(ids: [item.id], patch), saying: String(localized: "just.saved", defaultValue: "Saved")) }
                        dismiss()
                    } label: { Label("Save", icon: .check) }
                }
            }
            .interactiveDismissDisabled(title != item.title || note != item.note)
        }
        .onAppear {
            (title, note) = (item.title, item.note)
            isFocused = true
        }
    }
}
