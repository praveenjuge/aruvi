import AruviKit
import Testing

@MainActor struct ChoiceTests {
    /// Holds an answer back until it's let go.
    @MainActor private final class Gate {
        private let (wait, go) = AsyncStream.makeStream(of: Void.self)
        func pass() async { for await _ in wait { return } }
        func open() { go.yield() }
    }

    @Test func `leaves out an answer from before a pick`() async {
        let choice = Choice(), gate = Gate(), (asked, tell) = AsyncStream.makeStream(of: Void.self)
        let answer = Task { await choice.read { tell.yield(); await gate.pass(); return true } }
        for await _ in asked { break }
        await choice.send {}
        gate.open()
        #expect(await answer.value == nil)
    }

    @Test func `leaves out an answer asked for while a pick is sent`() async {
        let choice = Choice(), gate = Gate(), (began, tell) = AsyncStream.makeStream(of: Void.self)
        let sent = Task { await choice.send { tell.yield(); await gate.pass() } }
        for await _ in began { break }
        #expect(await choice.read { true } == nil)
        gate.open()
        await sent.value
        #expect(await choice.read { false } == false)
    }
}
