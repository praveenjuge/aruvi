import Foundation

/// Listens for changes to the library while the app is open, and connects again when the line drops.
public actor LiveUpdates {
    public enum Update: Sendable {
        case changed([LibraryEvent])
        /// It was away for a while, so anything may have changed.
        case reconnected
    }

    private let client: Client
    private let pingEvery: Duration = .seconds(30)

    public init(_ client: Client) { self.client = client }

    /// Runs until its task is cancelled.
    public func listen(_ tell: @Sendable (Update) async -> Void) async {
        var wait = 1.0
        // The app reads everything as it opens, so only a line that dropped or was turned away leaves something to catch up on.
        var isBehind = false
        while !Task.isCancelled {
            let socket = client.events()
            socket.resume()
            let ping = Task {
                while !Task.isCancelled {
                    try await Task.sleep(for: pingEvery)
                    try await socket.send(.string("ping"))
                }
            }
            await withTaskCancellationHandler {
                do {
                    // An answer to a ping is how it shows that it's open.
                    try await socket.send(.string("ping"))
                    while !Task.isCancelled {
                        let message = try await socket.receive()
                        if isBehind { await tell(.reconnected) }
                        isBehind = false
                        wait = 1
                        if case .string(let text) = message, let changes = Self.decode(text) { await tell(.changed(changes)) }
                    }
                } catch {}
            } onCancel: {
                socket.cancel(with: .goingAway, reason: nil)
            }
            ping.cancel()
            socket.cancel(with: .goingAway, reason: nil)
            isBehind = true
            wait = min(wait * 2, 60)
            try? await Task.sleep(for: .seconds(wait))
        }
    }

    static func decode(_ text: String) -> [LibraryEvent]? {
        guard let events = try? JSONDecoder().decode([LibraryEvent].self, from: Data(text.utf8)), !events.isEmpty else { return nil }
        return events
    }
}
