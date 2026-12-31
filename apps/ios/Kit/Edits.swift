/// Counts the changes made here, to notice an answer that's older than one of them.
///
/// A list asked for just before something is saved can arrive just after. It doesn't have the new item, which would
/// vanish until the next look.
@MainActor public final class Edits {
    private var count = 0
    public init() {}

    /// Something changed here, or the server took in a change.
    public func note() { count += 1 }

    /// Reads from the server, and again when something changed meanwhile.
    public func read<T: Sendable, Failure: Error>(_ ask: () async throws(Failure) -> T) async throws(Failure) -> T {
        for _ in 0..<3 {
            let before = count
            let answer = try await ask()
            if count == before { return answer }
        }
        return try await ask()
    }
}
