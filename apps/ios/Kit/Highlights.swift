import Foundation

/// Finds highlights in a text the way the web's reader does (`apps/web/src/components/Reader.ts`): by the quote and the
/// words before it, with every space left out, since the web and the phone lay the same page out differently.
public struct HighlightFinder {
    private let text: [UInt16]
    private let offsets: [Int]

    /// - Parameter skipping: parts the page doesn't have, such as the bullets this app draws.
    public init(_ string: String, skipping: [NSRange] = []) {
        var text: [UInt16] = []
        var offsets: [Int] = []
        var skipped = skipping.sorted { $0.location < $1.location }[...]
        for (offset, unit) in string.utf16.enumerated() {
            while let next = skipped.first, NSMaxRange(next) <= offset { skipped.removeFirst() }
            if let next = skipped.first, NSLocationInRange(offset, next) { continue }
            if Self.isSpace(unit) || unit == 0xFFFC { continue }
            text.append(unit)
            offsets.append(offset)
        }
        self.text = text
        self.offsets = offsets
    }

    public func range(quote: String, prefix: String) -> NSRange? {
        let key = Self.squash(quote)
        guard !key.isEmpty else { return nil }
        let before = Self.squash(prefix).suffix(40)
        let withPrefix = before.isEmpty ? nil : find(before + key).map { $0 + before.count }
        guard let start = withPrefix ?? find(key[...]) else { return nil }
        let from = offsets[start]
        return NSRange(location: from, length: offsets[start + key.count - 1] + 1 - from)
    }

    private func find(_ key: ArraySlice<UInt16>) -> Int? {
        guard key.count <= text.count, let first = key.first else { return nil }
        return text.withUnsafeBufferPointer { text in
            key.withUnsafeBufferPointer { key in
                (0...(text.count - key.count)).first { start in
                    text[start] == first && (1..<max(1, key.count)).allSatisfy { text[start + $0] == key[$0] }
                }
            }
        }
    }

    private static func squash(_ string: String) -> [UInt16] { string.utf16.filter { !isSpace($0) } }

    /// What `\s` matches in JavaScript.
    static func isSpace(_ unit: UInt16) -> Bool {
        switch unit {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
        default: false
        }
    }
}
