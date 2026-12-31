/// Something picked here, which an older answer from the server must not take back.
@MainActor public final class Choice {
    private var picks = 0, sending = 0
    public init() {}

    /// Sends what was picked.
    public func send<Failure: Error>(_ work: () async throws(Failure) -> Void) async throws(Failure) {
        picks += 1
        sending += 1
        defer { sending -= 1 }
        try await work()
    }

    /// What the server says, or nothing if it may have answered before it took in what was picked.
    public func read<T: Sendable, Failure: Error>(_ ask: () async throws(Failure) -> T) async throws(Failure) -> T? {
        let before = picks, wasSending = sending > 0
        let answer = try await ask()
        return wasSending || picks != before ? nil : answer
    }
}
