import Foundation
import Network
import Testing
@testable import AruviKit

/// Turns the first line away, as an Aruvi that's just coming back does, and answers the next ones.
private final class Door: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "door")
    private var lines: [NWConnection] = []

    init() throws {
        let options = NWProtocolWebSocket.Options()
        options.autoReplyPing = true
        let parameters = NWParameters.tcp
        parameters.defaultProtocolStack.applicationProtocols.insert(options, at: 0)
        listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { [self] line in
            lines.append(line)
            line.start(queue: queue)
            // One that was never started would stay open.
            if lines.count > 1 { answer(line) } else { line.forceCancel() }
        }
    }

    func open() async -> UInt16 {
        await withCheckedContinuation { done in
            listener.stateUpdateHandler = { [listener] state in if case .ready = state { done.resume(returning: listener.port!.rawValue) } }
            listener.start(queue: queue)
        }
    }
    func close() { listener.cancel() }

    private func answer(_ line: NWConnection) {
        line.receiveMessage { [self] data, _, _, error in
            guard data != nil, error == nil else { return }
            let context = NWConnection.ContentContext(identifier: "pong", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)])
            line.send(content: Data("pong".utf8), contentContext: context, completion: .contentProcessed { _ in })
            answer(line)
        }
    }
}

struct LiveTests {
    @Test(.timeLimit(.minutes(1))) func `catches up when the first try failed`() async throws {
        let door = try Door()
        defer { door.close() }
        let port = await door.open()
        let client = Client(Account(origin: URL(string: "http://localhost:\(port)")!, email: "me@example.com", cookie: "a=b"))
        let (heard, tell) = AsyncStream.makeStream(of: Bool.self)
        let listening = Task { await LiveUpdates(client).listen { if case .reconnected = $0 { tell.yield(true) } } }
        let late = Task { try await Task.sleep(for: .seconds(10)); tell.yield(false) }
        #expect(await heard.first { _ in true } == true)
        listening.cancel()
        late.cancel()
    }
}
