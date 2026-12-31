import CryptoKit
import Foundation
import ImageIO

/// Fetches pictures, makes them no bigger than they show, and keeps them for offline.
public actor Pictures {
    public static let shared = Pictures()
    private let memory = NSCache<NSString, PlatformImage>()
    private var loading: [String: Task<PlatformImage?, Never>] = [:]

    private init() { memory.totalCostLimit = 60 << 20 }

    public func picture(_ address: String, for client: Client, size: CGFloat) async -> PlatformImage? {
        let key = "\(client.origin)|\(address)|\(Int(size))"
        if let image = memory.object(forKey: key as NSString) { return image }
        if let task = loading[key] { return await task.value }
        let file = Disk.shared.pictures.appending(path: SHA256.hash(data: Data("\(client.origin)|\(address)".utf8)).map { String(format: "%02x", $0) }.joined())
        let task = Task.detached(priority: .userInitiated) { () -> PlatformImage? in
            if let image = Self.shrink(file, to: size) { return image }
            guard let data = try? await client.picture(address), data.count < 60 << 20 else { return nil }
            try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            guard let image = Self.shrink(file, to: size) else {
                try? FileManager.default.removeItem(at: file)
                return nil
            }
            return image
        }
        loading[key] = task
        let image = await task.value
        loading[key] = nil
        if let image { memory.setObject(image, forKey: key as NSString, cost: Int(size * size * 4)) }
        return image
    }

    public func forgetAll() { memory.removeAllObjects() }

    /// Lets the oldest go once they take up more than `limit` bytes.
    public nonisolated func trim(to limit: Int = 150 << 20) {
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: Disk.shared.pictures, includingPropertiesForKeys: Array(keys))) ?? []
        var used = 0
        let known = files.compactMap { file in (try? file.resourceValues(forKeys: keys)).map { (file, $0.fileSize ?? 0, $0.contentModificationDate ?? .distantPast) } }
        for (file, size, _) in known.sorted(by: { $0.2 > $1.2 }) {
            used += size
            if used > limit { try? FileManager.default.removeItem(at: file) }
        }
    }

    /// Reads only as much of a picture as it needs, so a huge one can't fill the memory.
    private static func shrink(_ file: URL, to size: CGFloat) -> PlatformImage? {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: size
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map { PlatformImage(cgImage: $0) }
    }
}
