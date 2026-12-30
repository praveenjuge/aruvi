import AruviKit
import PDFKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

/// Saves something new: a link, a note, photos, a scan or a PDF.
struct AddView: View {
    let start: Navigator.AddStart
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var folder: String?
    @State private var tags: [String] = []
    @State private var photos: [PhotosPickerItem] = []
    @State private var isPickingPhotos = false
    @State private var isPickingFile = false
    @State private var isScanning = false
    @State private var isReading = false
    @FocusState private var isFocused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Paste a link, or write a note", text: $text, axis: .vertical)
                        .lineLimit(4...12)
                        .focused($isFocused)
                        .accessibilityIdentifier("add-text")
                    if text.isEmpty {
                        PasteButton(payloadType: String.self) { strings in Task { @MainActor in text = strings.joined(separator: "\n") } }
                            .labelStyle(.titleAndIcon)
                            .buttonBorderShape(.capsule)
                    }
                }
                Section {
                    Button { isPickingPhotos = true } label: { Label("Photos", icon: .image) }
                    if VNDocumentCameraViewController.isSupported { Button { isScanning = true } label: { Label("Scan a document", icon: .scan) } }
                    Button { isPickingFile = true } label: { Label("PDF or image file", icon: .pdf) }
                }
                Section {
                    NavigationLink {
                        FolderChooser(folders: store.folders, selected: folder, make: { folder = store.makeFolder($0) }) { folder = $0 }
                    } label: {
                        LabeledContent { Text(verbatim: folder.map { store.folders.path(of: store.current($0)) } ?? String(localized: "None")) } label: { Label("Folder", icon: .folder) }
                    }
                    NavigationLink { TagChooser(known: store.tags.map(\.name), tags: $tags) } label: {
                        LabeledContent { Text(verbatim: tags.isEmpty ? String(localized: "None") : tags.formatted(.list(type: .and, width: .narrow))) } label: { Label("Tags", icon: .tag) }
                    }
                }
            }
            .disabled(isReading)
            .overlay { if isReading { ProgressView() } }
            .navigationTitle("Add")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Label("Cancel", icon: .x) } }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        store.save(text, folder: folder, tags: tags)
                        dismiss()
                    } label: { Label("Save", icon: .check) }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityIdentifier("save")
                }
            }
        }
        .onAppear {
            if case .link(let url) = start { text = url } else { isFocused = true }
            if case .folder(let id) = navigator.place, store.folders.first(where: { $0.id == id })?.isSmart == false { folder = id }
            if case .tag(let name) = navigator.place { tags = [name] }
        }
        .photosPicker(isPresented: $isPickingPhotos, selection: $photos, maxSelectionCount: 20, matching: .images)
        .onChange(of: photos) { if !photos.isEmpty { savePhotos() } }
        .fileImporter(isPresented: $isPickingFile, allowedContentTypes: [.pdf, .image], allowsMultipleSelection: true) { result in
            if case .success(let files) = result { saveFiles(files) }
        }
        .fullScreenCover(isPresented: $isScanning) {
            Scanner { pages in
                isScanning = false
                if !pages.isEmpty { saveScan(pages) }
            }
            .ignoresSafeArea()
        }
    }

    private func savePhotos() {
        isReading = true
        Task {
            for (index, photo) in photos.enumerated() {
                // The library may read only what a browser shows, so a photo in Apple's own format goes as a JPEG.
                guard let data = try? await photo.loadTransferable(type: Data.self), let ready = Uploads.ready(data) else { continue }
                store.save(ready.data, name: photos.count == 1 ? "Photo.\(ready.ending)" : "Photo \(index + 1).\(ready.ending)", mime: ready.mime, folder: folder, tags: tags)
            }
            dismiss()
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
        dismiss()
    }

    private func saveScan(_ pages: [UIImage]) {
        let document = PDFDocument()
        for (index, image) in pages.enumerated() { if let page = PDFPage(image: image) { document.insert(page, at: index) } }
        guard let data = document.dataRepresentation() else { return }
        let day = Date.now.formatted(.iso8601.year().month().day())
        store.save(data, name: "Scan \(day).pdf", mime: "application/pdf", folder: folder, tags: tags)
        dismiss()
    }
}

private struct Scanner: UIViewControllerRepresentable {
    let done: ([UIImage]) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(done: done) }
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let controller = VNDocumentCameraViewController()
        controller.delegate = context.coordinator
        return controller
    }
    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let done: ([UIImage]) -> Void
        init(done: @escaping ([UIImage]) -> Void) { self.done = done }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) { done((0..<scan.pageCount).map(scan.imageOfPage)) }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { done([]) }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: any Error) { done([]) }
    }
}
