import AruviKit
import SwiftUI
import UniformTypeIdentifiers

/// What another app shared, as something to save.
enum Shared {
    case link(url: String, title: String?, html: String?)
    case note(String)
    case file(Uploads.Ready, name: String)
    /// A page Safari hasn't got anything of yet. It doesn't say which.
    case unloaded

    static func read(_ items: [NSExtensionItem]) async -> [Shared] {
        let providers = items.flatMap { $0.attachments ?? [] }
        // Safari sends the page and its address both, and the page has more.
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.propertyList.identifier) {
            if let page = await page(provider) { return [page] }
        }
        var found: [Shared] = []
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) || provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                if let file = await file(provider) { found.append(file) }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                if let url = await url(provider), webAddress(url.absoluteString) != nil { return [.link(url: url.absoluteString, title: nil, html: nil)] }
            }
        }
        if !found.isEmpty { return found }
        for provider in providers where provider.canLoadObject(ofClass: String.self) {
            guard let text = await text(provider), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            // Many apps share a link with a few words around it.
            if let link = Address.link(in: text) { return [.link(url: link, title: nil, html: nil)] }
            return [.note(text)]
        }
        return []
    }

    private static func page(_ provider: NSItemProvider) async -> Shared? {
        await withCheckedContinuation { done in
            provider.loadItem(forTypeIdentifier: UTType.propertyList.identifier) { value, _ in
                let page = (value as? [String: Any])?[NSExtensionJavaScriptPreprocessingResultsKey] as? [String: Any]
                guard let url = page?["url"] as? String, webAddress(url) != nil else { return done.resume(returning: page?["url"] as? String == "about:blank" ? .unloaded : nil) }
                let html = page?["html"] as? String
                done.resume(returning: .link(url: url, title: page?["title"] as? String, html: html?.isEmpty == false ? html : nil))
            }
        }
    }

    private static func url(_ provider: NSItemProvider) async -> URL? {
        await withCheckedContinuation { done in _ = provider.loadObject(ofClass: URL.self) { url, _ in done.resume(returning: url) } }
    }
    private static func text(_ provider: NSItemProvider) async -> String? {
        await withCheckedContinuation { done in _ = provider.loadObject(ofClass: String.self) { text, _ in done.resume(returning: text) } }
    }
    private static func file(_ provider: NSItemProvider) async -> Shared? {
        let kind = provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) ? UTType.pdf : UTType.image
        let name = provider.suggestedName
        return await withCheckedContinuation { done in
            _ = provider.loadFileRepresentation(for: kind) { file, _, _ in
                // Mapped, since a share sheet gets little memory.
                guard let file, let data = try? Data(contentsOf: file, options: .mappedIfSafe), data.count <= 50 << 20, let ready = Uploads.ready(data) else { return done.resume(returning: nil) }
                let stem = ((name ?? file.lastPathComponent) as NSString).deletingPathExtension
                // The file goes when this returns, so its bytes have to be read by then.
                let copy = Uploads.Ready(data: Data(ready.data.withUnsafeBytes { Array($0) }), mime: ready.mime, ending: ready.ending)
                done.resume(returning: .file(copy, name: "\(stem).\(ready.ending)"))
            }
        }
    }
}
