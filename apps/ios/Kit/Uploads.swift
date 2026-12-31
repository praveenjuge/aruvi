import ImageIO
import Foundation
import UniformTypeIdentifiers

/// Gets a file ready for the server, which takes PDFs and the images every browser shows.
public enum Uploads {
    public struct Ready: Sendable {
        public var data: Data
        public var mime: String
        public var ending: String
        public init(data: Data, mime: String, ending: String) {
            self.data = data
            self.mime = mime
            self.ending = ending
        }
    }

    public static func ready(_ data: Data) -> Ready? {
        if data.starts(with: Data("%PDF-".utf8)) { return Ready(data: data, mime: "application/pdf", ending: "pdf") }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let kind = CGImageSourceGetType(source).flatMap({ UTType($0 as String) }) else { return nil }
        let known: [(UTType, String, String)] = [(.jpeg, "image/jpeg", "jpg"), (.png, "image/png", "png"), (.gif, "image/gif", "gif"), (.webP, "image/webp", "webp")]
        if let found = known.first(where: { $0.0 == kind }) { return Ready(data: data, mime: found.1, ending: found.2) }
        let out = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImageFromSource(writer, source, 0, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        return CGImageDestinationFinalize(writer) ? Ready(data: out as Data, mime: "image/jpeg", ending: "jpg") : nil
    }
}
