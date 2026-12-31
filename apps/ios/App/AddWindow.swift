#if os(macOS)
import AruviKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Saves something new, in a window that can stay beside the library, as a new note does in Notes.
struct AddWindow: View {
    static let id = "add"
    /// Opens one more. Only a view can, and the Dock and the menus aren't in one.
    static var open: (() -> Void)?

    struct File: Identifiable {
        let id = UUID()
        var data: Data
        var name: String
        var mime: String
        var picture: PlatformImage?
    }

    /// What's typed. When its window closes unsaved, the next one starts with it.
    @Observable final class Draft {
        private static let key = "drafts"
        /// Closed without saving, the last one last. The words are kept on the Mac too, for after quitting.
        private(set) static var left = (UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]).sorted { $0.key < $1.key }.map { Draft(id: $0.key, text: $0.value) }

        private let id: String
        var text: String { didSet { keep(isEmpty ? nil : text) } }
        var folder: String?
        var tags: [String] = []
        var files: [File] = []
        var isEmpty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && files.isEmpty }

        init(id: String = newId(), text: String = "") { (self.id, self.text) = (id, text) }

        private func keep(_ text: String?) {
            var texts = UserDefaults.standard.dictionary(forKey: Self.key) ?? [:]
            texts[id] = text
            UserDefaults.standard.set(texts, forKey: Self.key)
        }

        static func next() -> Draft { left.popLast() ?? Draft() }
        func close() { if !isEmpty { Self.left.append(self) } }
        static func forget() {
            left = []
            UserDefaults.standard.removeObject(forKey: key)
        }
    }

    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Draft?
    @State private var photos: [PhotosPickerItem] = []
    @State private var isPickingPhotos = false
    @State private var isPickingFile = false
    @State private var isPickingFolder = false
    @State private var isPickingTags = false
    @State private var isTarget = false
    @State private var problem: String?

    var body: some View {
        Group { if let draft { page(draft) } else { Color.paper } }
            .frame(minWidth: 380, minHeight: 240)
            .background(Color.paper.ignoresSafeArea())
            .navigationTitle("Add")
            .onAppear { if draft == nil { draft = .next() } }
            .onDisappear {
                draft?.close()
                draft = nil
            }
    }

    private func page(_ draft: Draft) -> some View {
        @Bindable var draft = draft
        return VStack(spacing: 0) {
            AddText(text: $draft.text) { files, picture in
                take(files)
                if let picture { take(picture, name: String(localized: "Photo")) }
            }
                .overlay(alignment: .topLeading) {
                    if draft.text.isEmpty {
                        Text("Paste a link, or write a note").font(.title3).foregroundStyle(.tertiary)
                            .padding(.horizontal, AddText.margin.width).padding(.top, AddText.margin.height)
                            .allowsHitTesting(false).accessibilityHidden(true)
                    }
                }
            if let link = link(in: draft.text) { preview(link) }
            if !draft.files.isEmpty { files(draft) }
            if let problem { Text(verbatim: problem).foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.bottom, 8) }
            Divider()
            bar(draft)
        }
        .overlay { if isTarget { Rectangle().strokeBorder(.tint, lineWidth: 3).ignoresSafeArea() } }
        .onDrop(of: [.fileURL, .image], isTargeted: $isTarget) { things in
            Task { await take(things) }
            return true
        }
        .photosPicker(isPresented: $isPickingPhotos, selection: $photos, maxSelectionCount: 20, matching: .images)
        .onChange(of: photos) {
            let picked = photos
            photos = []
            Task { for photo in picked { if let data = try? await photo.loadTransferable(type: Data.self) { take(data, name: String(localized: "Photo")) } } }
        }
        .fileImporter(isPresented: $isPickingFile, allowedContentTypes: [.pdf, .image], allowsMultipleSelection: true) { if case .success(let files) = $0 { take(files) } }
        .onChange(of: draft.text) { problem = nil }
    }

    // MARK: Parts

    private func link(in text: String) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return Address.isLink(text) ? text : nil
    }

    /// Says that a link will be saved, and which page it is if that's known already.
    private func preview(_ link: String) -> some View {
        let url = webAddress(link) ?? webAddress("https://\(link)")
        let known = store.items.values.first { $0.webURL == url }
        return HStack(spacing: 10) {
            Group { if let icon = known?.faviconUrl { Picture(address: icon, size: 64, otherwise: .link).clipShape(.rect(cornerRadius: 4)) } else { IconImage(.link).foregroundStyle(ItemType.link.color) } }
                .frame(width: 20, height: 20)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: known?.shownTitle ?? url?.host() ?? link).fontWeight(.medium).lineLimit(1)
                Text(known == nil ? "Link" : "Already in your library").font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(Color.fill, in: .rect(cornerRadius: 10))
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("link-preview")
    }

    private func files(_ draft: Draft) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 10) {
                ForEach(draft.files) { file in
                    Group { if let picture = file.picture { Image(platform: picture).resizable().scaledToFill() } else { IconImage(.pdf).font(.title2) } }
                        .frame(width: 64, height: 64)
                        .background(Color.fill)
                        .clipShape(.rect(cornerRadius: 8))
                        .overlay(alignment: .topTrailing) {
                            Button("Remove", icon: .x) { draft.files.removeAll { $0.id == file.id } }
                                .labelStyle(.iconOnly).font(.caption).buttonStyle(.plain).foregroundStyle(.white)
                                .frame(width: 18, height: 18).background(.black.opacity(0.65), in: .circle).padding(3)
                        }
                        .help(Text(verbatim: file.name))
                        .accessibilityLabel(Text(verbatim: file.name))
                }
            }
            .padding(.horizontal, 20)
        }
        .scrollIndicators(.hidden)
        .padding(.bottom, 12)
    }

    private func bar(_ draft: Draft) -> some View {
        @Bindable var draft = draft
        return HStack(spacing: 8) {
            Menu { Group {
                Button("Photos", icon: .image) { isPickingPhotos = true }
                Button("PDF or image file", icon: .pdf) { isPickingFile = true }
            }.inMenu() } label: { Label("Attach", icon: .attach).labelStyle(.iconOnly) }
                .menuStyle(.button).menuIndicator(.hidden).fixedSize().help("Attach").accessibilityIdentifier("attach")
            Button { isPickingFolder = true } label: { choice(draft.folder.map { store.folders.path(of: store.current($0)) }, or: "Folder", icon: .folder) }
                .popover(isPresented: $isPickingFolder, arrowEdge: .bottom) {
                    FolderChooser(folders: store.folders, selected: draft.folder, make: { draft.folder = store.makeFolder($0) }) { draft.folder = $0 }
                }
                .accessibilityIdentifier("folder")
            Button { isPickingTags = true } label: { choice(draft.tags.isEmpty ? nil : draft.tags.formatted(.list(type: .and, width: .narrow)), or: "Tags", icon: .tag) }
                .popover(isPresented: $isPickingTags, arrowEdge: .bottom) { TagChooser(known: store.tags.map(\.name), tags: $draft.tags) }
                .accessibilityIdentifier("tags")
            Spacer(minLength: 0)
            Button("Save") { save(draft) }
                .buttonStyle(.borderedProminent).tint(.selected)
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(draft.isEmpty)
                .accessibilityIdentifier("save")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    private func choice(_ picked: String?, or title: LocalizedStringKey, icon: Icon) -> some View {
        Label { if let picked { Text(verbatim: picked) } else { Text(title) } } icon: { IconImage(icon) }.lineLimit(1).frame(maxWidth: 130).fixedSize(horizontal: true, vertical: false)
    }

    // MARK: Files

    private func take(_ files: [URL]) {
        for file in files {
            let isOpen = file.startAccessingSecurityScopedResource()
            defer { if isOpen { file.stopAccessingSecurityScopedResource() } }
            if let data = try? Data(contentsOf: file, options: .mappedIfSafe) { take(data, name: file.deletingPathExtension().lastPathComponent) }
        }
    }
    private func take(_ data: Data, name: String) {
        guard let ready = Uploads.ready(data) else { return problem = String(localized: "Only images and PDFs can be saved.") }
        problem = nil
        draft?.files.append(File(data: ready.data, name: "\(name).\(ready.ending)", mime: ready.mime, picture: PlatformImage(data: ready.data)))
    }
    private func take(_ things: [NSItemProvider]) async {
        for thing in things {
            if thing.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier), let url = await url(of: thing) { take([url]) } else if let data = await picture(of: thing) { take(data, name: thing.suggestedName ?? String(localized: "Photo")) }
        }
    }
    private func url(of thing: NSItemProvider) async -> URL? {
        await withCheckedContinuation { done in _ = thing.loadObject(ofClass: URL.self) { url, _ in done.resume(returning: url) } }
    }
    private func picture(of thing: NSItemProvider) async -> Data? {
        await withCheckedContinuation { done in _ = thing.loadDataRepresentation(for: .image) { data, _ in done.resume(returning: data) } }
    }

    private func save(_ draft: Draft) {
        for file in draft.files { store.save(file.data, name: file.name, mime: file.mime, folder: draft.folder, tags: draft.tags) }
        store.save(draft.text, folder: draft.folder, tags: draft.tags)
        (draft.text, draft.files) = ("", [])
        dismiss()
    }
}

/// Plain text that takes files too. SwiftUI's own would turn a pasted file into its path.
struct AddText: NSViewRepresentable {
    static let margin = CGSize(width: 20, height: 16)
    @Binding var text: String
    let take: ([URL], Data?) -> Void

    init(text: Binding<String>, take: @escaping ([URL], Data?) -> Void) { (_text, self.take) = (text, take) }

    func makeNSView(context: Context) -> NSScrollView {
        let view = TextView(usingTextLayoutManager: true)
        view.isRichText = false
        view.allowsUndo = true
        view.font = .preferredFont(forTextStyle: .title3)
        view.textColor = .labelColor
        view.drawsBackground = false
        // Each side already has the room that's kept beside a line.
        view.textContainer?.lineFragmentPadding = 0
        view.textContainerInset = Self.margin
        view.isVerticallyResizable = true
        view.autoresizingMask = .width
        view.maxSize = CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
        view.delegate = context.coordinator
        view.setAccessibilityIdentifier("add-text")
        view.setAccessibilityLabel(String(localized: "Paste a link, or write a note"))
        // Files dropped here go to the window.
        view.unregisterDraggedTypes()
        let scroll = NSScrollView()
        scroll.documentView = view
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        return scroll
    }
    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let view = scroll.documentView as? TextView else { return }
        view.take = take
        if view.string != text { view.string = text }
    }
    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: AddText
        init(parent: AddText) { self.parent = parent }
        func textDidChange(_ note: Notification) { if let view = note.object as? NSTextView { parent.text = view.string } }
    }

    final class TextView: NSTextView {
        var take: (([URL], Data?) -> Void)?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            window?.makeFirstResponder(self)
        }
        /// Files that were copied, or a picture that's nothing but a picture.
        private var copied: (files: [URL], picture: Data?) {
            let board = NSPasteboard.general
            if let files = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !files.isEmpty { return (files, nil) }
            return ([], board.string(forType: .string) == nil ? board.data(forType: .png) ?? board.data(forType: .tiff) : nil)
        }
        override func paste(_ sender: Any?) {
            let (files, picture) = copied
            if files.isEmpty, picture == nil { pasteAsPlainText(sender) } else { take?(files, picture) }
        }
        override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
            item.action == #selector(paste(_:)) && (!copied.files.isEmpty || copied.picture != nil) || super.validateUserInterfaceItem(item)
        }
    }
}
#endif
