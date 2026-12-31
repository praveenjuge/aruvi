/// Does something after a while, unless it's started again, held or cancelled first.
@MainActor public final class Countdown {
    private let clock: any Clock<Duration>
    private var waiting: Task<Void, Never>?
    private var last: (time: Duration, end: () -> Void)?

    public init(clock: any Clock<Duration> = ContinuousClock()) { self.clock = clock }

    public func start(_ time: Duration, then end: @escaping () -> Void) {
        last = (time, end)
        waiting?.cancel()
        waiting = Task { [clock] in
            try? await clock.sleep(for: time)
            if !Task.isCancelled { end() }
        }
    }

    /// Stops the time for as long as a finger is on it.
    public func hold() { waiting?.cancel() }
    /// Starts over, so there's time to read on.
    public func letGo() { if let last { start(last.time, then: last.end) } }

    public func cancel() {
        waiting?.cancel()
        last = nil
    }
}
