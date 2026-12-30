import Foundation

/// Where an Aruvi is, from what someone typed.
public enum Address {
    #if DEBUG
    public static let allowsLocal = true
    #else
    public static let allowsLocal = false
    #endif

    /// `aruvi.example.com` means HTTPS, and so does a typed `http://`, since a password goes there next.
    /// Only an Aruvi on this machine may do without, in debug builds.
    public static func origin(of input: String, allowsLocal: Bool = allowsLocal) -> URL? {
        let typed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty, typed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else { return nil }
        let withScheme = typed.contains("://") ? typed : "https://\(typed)"
        guard let parts = URLComponents(string: withScheme), let scheme = parts.scheme?.lowercased(), scheme == "https" || scheme == "http",
              parts.user == nil, parts.password == nil,
              let host = parts.host?.lowercased(), !host.isEmpty
        else { return nil }
        let isLocal = ["localhost", "127.0.0.1", "[::1]", "::1"].contains(host)
        guard isLocal ? allowsLocal : host.contains(".") && !host.hasPrefix(".") && !host.hasSuffix(".") else { return nil }
        var origin = URLComponents()
        origin.scheme = isLocal ? "http" : "https"
        origin.host = parts.host?.lowercased()
        if let port = parts.port, !(origin.scheme == "https" && port == 443), !(origin.scheme == "http" && port == 80) {
            // A port typed for plain HTTP isn't where HTTPS is.
            guard isLocal || scheme == "https" || port != 80 else { return origin.url }
            origin.port = port
        }
        return origin.url
    }

    public static func looksLikeEmail(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).wholeMatch(of: /[^\s@]+@[^\s@]+\.[^\s@]+/) != nil
    }

    /// The link in a text someone shared or typed, if there is one: `packages/api/src/urls.ts` has the same rule.
    public static func link(in text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if isLink(trimmed) { return trimmed }
        guard let found = trimmed.firstMatch(of: /(?i)https?:\/\/[^\s<>"']+/) else { return nil }
        return String(found.output).replacing(/[.,;:!?)\]}]+$/, with: "")
    }

    public static func isLink(_ text: String) -> Bool {
        text.wholeMatch(of: /(?i)https?:\/\/\S+/) != nil || text.wholeMatch(of: /(?i)(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?/) != nil
    }
}

/// A UUIDv7, whose first bits are the time, so ids made later sort later.
public func newId(at now: Date = .now) -> String {
    var bytes = (0..<16).map { _ in UInt8.random(in: .min ... .max) }
    let time = UInt64(now.timeIntervalSince1970 * 1000)
    for index in 0..<6 { bytes[index] = UInt8(truncatingIfNeeded: time >> UInt64(40 - index * 8)) }
    bytes[6] = 0x70 | (bytes[6] & 0x0F)
    bytes[8] = 0x80 | (bytes[8] & 0x3F)
    let hex = bytes.map { String(format: "%02x", $0) }.joined()
    let at = [8, 12, 16, 20]
    return String(hex.enumerated().flatMap { at.contains($0.offset) ? ["-", $0.element] : [$0.element] })
}
