import Foundation

public enum APIError: Error, Equatable, Sendable {
    /// No answer: no connection, or the Aruvi can't be reached.
    case offline
    /// The sign-in ended.
    case signedOut
    /// The server said no, and will again. The code is Better Auth's, when it has one.
    case refused(status: Int, message: String, code: String?)
    /// It might work in a while.
    case busy
    case notAruvi
}

/// Talks to one Aruvi. It keeps no cookies and no cache of its own, and never carries the sign-in to another address.
public struct Client: Sendable {
    public let origin: URL
    public let cookie: String?

    public init(origin: URL, cookie: String? = nil) {
        self.origin = origin
        self.cookie = cookie
    }
    public init(_ account: Account) { self.init(origin: account.origin, cookie: account.cookie) }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 30
        config.waitsForConnectivity = false
        return URLSession(configuration: config, delegate: StayHome(), delegateQueue: nil)
    }()

    /// The server knows the app by this: it names the device in Settings and keeps the sign-in for a year.
    public static let userAgent: String = {
        let version = Bundle(for: StayHome.self).object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        let os = ProcessInfo.processInfo.operatingSystemVersion
        let number = "\(os.majorVersion).\(os.minorVersion)" + (os.patchVersion > 0 ? ".\(os.patchVersion)" : "")
        #if targetEnvironment(macCatalyst)
        return "Aruvi/\(version) (Mac; macOS \(number))"
        #else
        var info = utsname()
        uname(&info)
        let real: String = withUnsafeBytes(of: &info.machine) { bytes in String(decoding: Array(bytes.prefix { $0 != 0 }), as: UTF8.self) }
        let machine: String = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? real
        return machine.hasPrefix("iPad") ? "Aruvi/\(version) (iPad; iPadOS \(number))" : "Aruvi/\(version) (iPhone; iOS \(number))"
        #endif
    }()

    public func request(_ method: String, _ path: String, query: [String: String?] = [:]) -> URLRequest {
        var parts = URLComponents(url: origin, resolvingAgainstBaseURL: false)!
        parts.path = path
        let given = query.compactMap { name, value in value.map { URLQueryItem(name: name, value: $0) } }.sorted { $0.name < $1.name }
        if !given.isEmpty {
            parts.queryItems = given
            // URLComponents leaves + alone, and the server reads it as a space.
            parts.percentEncodedQuery = parts.percentEncodedQuery?.replacing("+", with: "%2B")
        }
        var request = URLRequest(url: parts.url!)
        request.httpMethod = method
        request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
        // Without it every change is refused: the server lets a cookie change things only from its own pages.
        request.setValue(originHeader, forHTTPHeaderField: "Origin")
        if let cookie { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
        return request
    }

    public var originHeader: String { origin.absoluteString.hasSuffix("/") ? String(origin.absoluteString.dropLast()) : origin.absoluteString }

    @discardableResult
    public func send(_ method: String, _ path: String, query: [String: String?] = [:], body: JSON? = nil) async throws(APIError) -> Data {
        var request = request(method, path, query: query)
        if let body {
            request.httpBody = try? JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return try await run(request).0
    }

    public func get<T: Decodable>(_ path: String, query: [String: String?] = [:]) async throws(APIError) -> T {
        try Self.decode(try await send("GET", path, query: query))
    }

    static func decode<T: Decodable>(_ data: Data) throws(APIError) -> T {
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw .notAruvi }
    }

    func run(_ request: URLRequest, uploading file: URL? = nil) async throws(APIError) -> (Data, HTTPURLResponse) {
        #if DEBUG
        if ProcessInfo.processInfo.environment["ARUVI_OFFLINE"] == "1" { throw .offline }
        #endif
        let data: Data, response: URLResponse
        do {
            (data, response) = if let file { try await Self.session.upload(for: request, fromFile: file) } else { try await Self.session.data(for: request) }
        } catch {
            throw .offline
        }
        guard let http = response as? HTTPURLResponse else { throw .notAruvi }
        switch http.statusCode {
        case 200..<300: return (data, http)
        case 401 where cookie != nil: throw .signedOut
        case 408, 425, 429, 500...: throw .busy
        case 300..<400: throw .notAruvi
        default:
            let answer = try? JSONDecoder().decode(JSON.self, from: data)
            throw .refused(status: http.statusCode, message: answer?["message"]?.text ?? "", code: answer?["code"]?.text)
        }
    }

    // MARK: Signing in

    /// Checks that an Aruvi answers here, before anyone types a password.
    public func hello() async throws(APIError) -> SessionInfo {
        do throws(APIError) { return try await get("/api/v1/session") } catch {
            switch error {
            case .refused, .signedOut: throw .notAruvi
            default: throw error
            }
        }
    }

    public func signIn(email: String, password: String) async throws(APIError) -> Account {
        var request = request("POST", "/api/auth/sign-in/email")
        request.httpBody = try? JSONEncoder().encode(["email": .string(email), "password": .string(password)] as JSON)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let (_, response) = try await run(request)
        guard let cookie = Self.sessionCookie(in: response, from: origin) else { throw .notAruvi }
        return Account(origin: origin, email: email, cookie: cookie)
    }

    static func sessionCookie(in response: HTTPURLResponse, from origin: URL) -> String? {
        let headers = response.allHeaderFields.reduce(into: [String: String]()) { $0["\($1.key)"] = "\($1.value)" }
        return HTTPCookie.cookies(withResponseHeaderFields: headers, for: origin)
            .first { $0.name.hasSuffix("aruvi.session_token") && !$0.value.isEmpty }
            .map { "\($0.name)=\($0.value)" }
    }

    public func requestPasswordReset(email: String) async throws(APIError) { try await send("POST", "/api/auth/request-password-reset", body: ["email": .string(email)]) }
    public func register(email: String) async throws(APIError) { try await send("POST", "/api/auth/register", body: ["email": .string(email)]) }
    public func signOut() async throws(APIError) { try await send("POST", "/api/auth/sign-out", body: [:]) }
    public func deleteAccount(password: String) async throws(APIError) { try await send("POST", "/api/auth/delete-user", body: ["password": .string(password)]) }

    // MARK: Reading

    public func items(q: String = "", folder: String? = nil, sort: ItemSort? = nil, offset: Int = 0, limit: Int = 60) async throws(APIError) -> ItemPage {
        try await get("/api/v1/items", query: [
            "q": q.isEmpty ? nil : q, "folder": folder, "sort": sort?.rawValue,
            "offset": offset == 0 ? nil : String(offset), "limit": String(limit)
        ])
    }
    public func item(_ id: String) async throws(APIError) -> ItemDetail { try await get("/api/v1/items/\(id)") }
    public func related(_ id: String) async throws(APIError) -> [Item] { try await get("/api/v1/items/\(id)/related", query: ["limit": "6"]) }
    public func highlights(offset: Int = 0) async throws(APIError) -> HighlightPage { try await get("/api/v1/highlights", query: ["offset": "\(offset)", "limit": "50"]) }
    public func shuffle() async throws(APIError) -> ShuffledItem { try await get("/api/v1/items/shuffle") }
    public func keep(_ id: String) async throws(APIError) { try await send("POST", "/api/v1/items/keep", body: ["ids": JSON([id])]) }
    public func devices() async throws(APIError) -> [Device] { try await get("/api/v1/account/sessions") }
    public func signOut(device id: String) async throws(APIError) { try await send("DELETE", "/api/v1/account/sessions/\(id)") }
    public func storage() async throws(APIError) -> StorageUsage { try await get("/api/v1/me/storage") }
    public func keepsSnapshots() async throws(APIError) -> Bool {
        let settings: JSON = try await get("/api/v1/me/settings")
        guard let keeps = settings["snapshots"]?.flag else { throw .notAruvi }
        return keeps
    }
    public func keepSnapshots(_ on: Bool) async throws(APIError) { try await send("PATCH", "/api/v1/me/settings", body: ["snapshots": .bool(on)]) }
    public func activity(by actor: ActivityEntry.Actor? = nil, offset: Int = 0) async throws(APIError) -> ActivityPage {
        try await get("/api/v1/activity", query: ["by": actor?.rawValue, "offset": offset == 0 ? nil : "\(offset)", "limit": "50"])
    }
    public func takeBack(activity id: String, again: Bool) async throws(APIError) { try await send("POST", "/api/v1/activity/\(id)/\(again ? "redo" : "undo")") }
    public func folders() async throws(APIError) -> [Folder] { try await get("/api/v1/folders") }
    public func tags() async throws(APIError) -> [TagSummary] { try await get("/api/v1/tags") }

    /// Whether new saves can carry an id made here, so that sending one again can't save it twice.
    public func takesIds() async throws(APIError) -> Bool {
        let spec: JSON = try await get("/api/v1/openapi.json")
        return Self.takesIds(spec)
    }
    static func takesIds(_ spec: JSON) -> Bool {
        let schema = spec["paths"]?["/api/v1/items/notes"]?["post"]?["requestBody"]?["content"]?["application/json"]?["schema"]
        guard let schema else { return false }
        let name = schema["$ref"]?.text?.split(separator: "/").last.map(String.init)
        return (name.flatMap { spec["components"]?["schemas"]?[$0] } ?? schema)["properties"]?["id"] != nil
    }

    /// A picture. The sign-in goes along only to this Aruvi's own files; any other site sees nothing about who asks.
    public func picture(_ address: String) async throws(APIError) -> Data {
        if address.hasPrefix("/"), !address.hasPrefix("//") { return try await send("GET", address) }
        guard let url = webAddress(address), url.scheme == "https" else { throw .refused(status: 0, message: "", code: nil) }
        var request = URLRequest(url: url)
        request.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        return try await Client(origin: origin).run(request).0
    }

    /// Changes to the library as they happen.
    public func events() -> URLSessionWebSocketTask {
        var request = request("GET", "/api/v1/events")
        var parts = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!
        parts.scheme = parts.scheme == "http" ? "ws" : "wss"
        request.url = parts.url
        return Self.session.webSocketTask(with: request)
    }

    // MARK: Uploading

    /// Writes the form to a file first, so a 50 MB scan never has to fit in the memory a share extension gets.
    func upload(_ file: URL, name: String, mime: String, fields: [(String, String)]) async throws(APIError) -> Data {
        let boundary = "aruvi-\(UUID().uuidString)"
        let form = FileManager.default.temporaryDirectory.appending(path: "\(boundary).form")
        defer { try? FileManager.default.removeItem(at: form) }
        do { try Self.writeForm(to: form, boundary: boundary, file: file, name: name, mime: mime, fields: fields) } catch {
            throw .refused(status: 0, message: "", code: "FILE_GONE")
        }
        var request = request("POST", "/api/v1/items/files")
        request.timeoutInterval = 300
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        return try await run(request, uploading: form).0
    }

    static func writeForm(to form: URL, boundary: String, file: URL, name: String, mime: String, fields: [(String, String)]) throws {
        FileManager.default.createFile(atPath: form.path, contents: nil)
        let out = try FileHandle(forWritingTo: form)
        defer { try? out.close() }
        for (key, value) in fields {
            try out.write(contentsOf: Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n".utf8))
        }
        // A name with a quote or a line break in it would end the header early.
        let safe = String(name.map { "\"\\\r\n".contains($0) ? "_" : $0 })
        try out.write(contentsOf: Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safe)\"\r\nContent-Type: \(mime)\r\n\r\n".utf8))
        let source = try FileHandle(forReadingFrom: file)
        defer { try? source.close() }
        while let chunk = try source.read(upToCount: 1 << 20), !chunk.isEmpty { try out.write(contentsOf: chunk) }
        try out.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))
    }
}

/// Follows a redirect only within the same site, since the headers, the sign-in among them, go along.
private final class StayHome: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
        guard let from = task.originalRequest, let to = request.url else { return nil }
        if from.value(forHTTPHeaderField: "Cookie") == nil, from.value(forHTTPHeaderField: "Origin") == nil { return request }
        return from.url?.host() == to.host() && from.url?.scheme == to.scheme && from.url?.port == to.port ? request : nil
    }
}
