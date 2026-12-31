import AruviKit
import Synchronization
import Testing

@MainActor struct CountdownTests {
    @Test func `the last one started is the one that ends`() async {
        let clock = HandClock(), countdown = Countdown(clock: clock)
        var ended: [String] = []
        countdown.start(.seconds(5)) { ended.append("first") }
        await clock.move(by: .seconds(4))
        countdown.start(.seconds(5)) { ended.append("second") }
        await clock.move(by: .seconds(4))
        #expect(ended.isEmpty)
        await clock.move(by: .seconds(1))
        #expect(ended == ["second"])
    }

    @Test func `it waits while held, then starts over`() async {
        let clock = HandClock(), countdown = Countdown(clock: clock)
        var ended = 0
        countdown.start(.seconds(3)) { ended += 1 }
        await clock.move(by: .seconds(2))
        countdown.hold()
        await clock.move(by: .seconds(60))
        #expect(ended == 0)
        countdown.letGo()
        await clock.move(by: .seconds(2))
        #expect(ended == 0)
        await clock.move(by: .seconds(1))
        #expect(ended == 1)
    }

    @Test func `a cancelled one never ends`() async {
        let clock = HandClock(), countdown = Countdown(clock: clock)
        var ended = 0
        countdown.start(.seconds(3)) { ended += 1 }
        countdown.cancel()
        countdown.letGo()
        await clock.move(by: .seconds(60))
        #expect(ended == 0)
    }
}

/// A clock that only moves when it's told to.
private final class HandClock: Clock {
    struct Instant: InstantProtocol {
        var time = Duration.zero
        func advanced(by duration: Duration) -> Instant { Instant(time: time + duration) }
        func duration(to other: Instant) -> Duration { other.time - time }
        static func < (a: Instant, b: Instant) -> Bool { a.time < b.time }
    }
    private let time = Mutex(Instant())
    var now: Instant { time.withLock { $0 } }
    var minimumResolution: Duration { .zero }

    func sleep(until deadline: Instant, tolerance: Duration?) async throws {
        while now < deadline {
            try Task.checkCancellation()
            await Task.yield()
        }
    }
    @MainActor func move(by duration: Duration) async {
        // Lets what was just started look at the clock first, and what was waiting see it move.
        for _ in 0..<200 { await Task.yield() }
        time.withLock { $0 = $0.advanced(by: duration) }
        for _ in 0..<200 { await Task.yield() }
    }
}
