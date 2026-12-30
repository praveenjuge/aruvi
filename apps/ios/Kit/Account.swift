import Foundation
import Security

/// Who is signed in, and where. The password is never part of it.
public struct Account: Codable, Hashable, Sendable {
    public var origin: URL
    public var email: String
    /// The session cookie, as `name=value`.
    public var cookie: String
    public init(origin: URL, email: String, cookie: String) {
        self.origin = origin
        self.email = email
        self.cookie = cookie
    }
}

/// Keeps the sign-in in the Keychain, in the group the share extension and the widget read too.
/// It isn't in the cookie store, which would drop it when its Max-Age runs out, well before the sign-in itself ends.
public enum AccountStore {
    public static let group = "group.com.praveenjuge.aruvi"

    private static var query: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "com.praveenjuge.aruvi",
            kSecAttrAccount: "session",
            kSecAttrAccessGroup: group,
            kSecUseDataProtectionKeychain: true
        ]
    }

    public static func load() -> Account? {
        var search = query
        search[kSecReturnData] = true
        var found: CFTypeRef?
        let status = SecItemCopyMatching(search as CFDictionary, &found)
        if status == errSecSuccess, let data = found as? Data { return try? JSONDecoder().decode(Account.self, from: data) }
        return unsigned(status) ? (try? Data(contentsOf: unsignedFile)).flatMap { try? JSONDecoder().decode(Account.self, from: $0) } : nil
    }

    @discardableResult
    public static func save(_ account: Account) -> Bool {
        guard let data = try? JSONEncoder().encode(account) else { return false }
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData] = data
        // Readable while locked, once unlocked after a restart, so the widget can refresh. Never in a backup.
        item[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        if unsigned(status) { return (try? data.write(to: unsignedFile, options: .atomic)) != nil }
        return status == errSecSuccess
    }

    public static func clear() {
        if unsigned(SecItemDelete(query as CFDictionary)) { try? FileManager.default.removeItem(at: unsignedFile) }
    }

    private static var unsignedFile: URL { Disk.shared.root.appending(path: "debug-session.json") }

    /// A debug build for the Mac that no team signed can't use the Keychain at all. A release always can.
    private static func unsigned(_ status: OSStatus) -> Bool {
        #if DEBUG && targetEnvironment(macCatalyst)
        status == errSecMissingEntitlement
        #else
        false
        #endif
    }
}
