import AruviKit
import PDFKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
#if !os(macOS)
import VisionKit
#endif

/// Saves something new: a link, a note, photos, a scan or a PDF.
struct AddView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var photos: [PhotosPickerItem] = []
    @State private var isPickingPhotos = false
    @State private var isPickingFile = false
    @State private var isScanning = false
    @State private var isReading = false
    @FocusState private var isFocused: Bool

    var body: some View {
        @Bindable var draft = navigator.draft
        Form {
            Section {
                TextField("Paste a link, or write a note", text: $draft.text, prompt: Text("Paste a link, or write a note"), axis: .vertical)
                    // A Mac would put the words on the left and what's typed on the far right.
                    .labelsHidden()
                    .lineLimit(4...12)
                    .focused($isFocused)
                    .accessibilityIdentifier("add-text")
                if draft.text.isEmpty {
                    PasteButton(payloadType: String.self) { strings in Task { @MainActor in draft.text = strings.joined(separator: "\n") } }
                        .labelStyle(.titleAndIcon)
                        .buttonBorderShape(.capsule)
                }
            }
            Section {
                Button { isPickingPhotos = true } label: { Label("Photos", icon: .image) }
                #if !os(macOS)
                if VNDocumentCameraViewController.isSupported { Button { isScanning = true } label: { Label("Scan a document", icon: .scan) } }
                #endif
                Button { isPickingFile = true } label: { Label("PDF or image file", icon: .pdf) }
            }
            Section {
                NavigationLink {
                    FolderChooser(folders: store.folders, selected: draft.folder, make: { draft.folder = store.makeFolder($0) }) { draft.folder = $0 }
                } label: {
                    LabeledContent { Text(verbatim: draft.folder.map { store.folders.path(of: store.current($0)) } ?? String(localized: "None")) } label: { Label("Folder", icon: .folder) }
                }
                NavigationLink { TagChooser(known: store.tags.map(\.name), tags: $draft.tags) } label: {
                    LabeledContent { Text(verbatim: draft.tags.isEmpty ? String(localized: "None") : draft.tags.formatted(.list(type: .and, width: .narrow))) } label: { Label("Tags", icon: .tag) }
                }
            }
        }
        .boxes()
        // It hides the tabs, so any swipe puts it away. Following the finger takes one that reaches the keys.
        .scrollDismissesKeyboard(.immediately)
        .disabled(isReading)
        .overlay { if isReading { ProgressView() } }
        .navigationTitle("Add")
        .pageTitle(navigator.isWide ? .small : .inlineLarge)
        .toolbar {
            if navigator.isWide {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { navigator.sheet = nil } }
                ToolbarItem(placement: .confirmationAction) { saveButton }
            } else {
                ToolbarItem(placement: .primaryAction) { saveButton }
            }
        }
        .photosPicker(isPresented: $isPickingPhotos, selection: $photos, maxSelectionCount: 20, matching: .images)
        .onChange(of: photos) { if !photos.isEmpty { savePhotos() } }
        .fileImporter(isPresented: $isPickingFile, allowedContentTypes: [.pdf, .image], allowsMultipleSelection: true) { result in
            if case .success(let files) = result { saveFiles(files) }
        }
        #if !os(macOS)
        .fullScreenCover(isPresented: $isScanning) {
            Scanner { pages in
                isScanning = false
                if !pages.isEmpty { saveScan(pages) }
            }
            .ignoresSafeArea()
        }
        #endif
    }

    /// Filled only when there's something to save: a filled button that's off is a grey disc.
    @ViewBuilder private var saveButton: some View {
        let button = Button {
            store.save(navigator.draft.text, folder: folder, tags: tags)
            finish()
        } label: { Label("Save", icon: .check) }
        .accessibilityIdentifier("save")
        if hasText { button.buttonStyle(.glassProminent) } else { button.disabled(true) }
    }

    private var hasText: Bool { !navigator.draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var folder: String? { navigator.draft.folder }
    private var tags: [String] { navigator.draft.tags }

    /// Ready for the next one. The note at the bottom says it was saved.
    private func finish() {
        isFocused = false
        navigator.draft.clear()
        if navigator.sheet == .add { navigator.sheet = nil }
    }

    /// Words that were typed but not saved stay.
    private func finishFiles() { if navigator.draft.text.isEmpty { finish() } }

    private func savePhotos() {
        isReading = true
        Task {
            defer { isReading = false }
            for (index, photo) in photos.enumerated() {
                // The library may read only what a browser shows, so a photo in Apple's own format goes as a JPEG.
                guard let data = try? await photo.loadTransferable(type: Data.self), let ready = Uploads.ready(data) else { continue }
                store.save(ready.data, name: photos.count == 1 ? "Photo.\(ready.ending)" : "Photo \(index + 1).\(ready.ending)", mime: ready.mime, folder: folder, tags: tags)
            }
            photos = []
            finishFiles()
        }
    }

    private func saveFiles(_ files: [URL]) {
        for file in files {
            let isOpen = file.startAccessingSecurityScopedResource()
            defer { if isOpen { file.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: file, options: .mappedIfSafe) else { continue }
            guard let ready = Uploads.ready(data) else {
                store.toast = .init(text: String(localized: "Only images and PDFs can be saved."))
                continue
            }
            store.save(ready.data, name: file.deletingPathExtension().lastPathComponent + ".\(ready.ending)", mime: ready.mime, folder: folder, tags: tags)
        }
        finishFiles()
    }

    #if !os(macOS)
    private func saveScan(_ pages: [PlatformImage]) {
        let document = PDFDocument()
        for (index, image) in pages.enumerated() { if let page = PDFPage(image: image) { document.insert(page, at: index) } }
        guard let data = document.dataRepresentation() else { return }
        let day = Date.now.formatted(.iso8601.year().month().day())
        store.save(data, name: "Scan \(day).pdf", mime: "application/pdf", folder: folder, tags: tags)
        finishFiles()
    }
    #endif
}

#if !os(macOS)
private struct Scanner: UIViewControllerRepresentable {
    let done: ([PlatformImage]) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(done: done) }
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let controller = VNDocumentCameraViewController()
        controller.delegate = context.coordinator
        return controller
    }
    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let done: ([PlatformImage]) -> Void
        init(done: @escaping ([PlatformImage]) -> Void) { self.done = done }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) { done((0..<scan.pageCount).map(scan.imageOfPage)) }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { done([]) }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: any Error) { done([]) }
    }
}
#endif
