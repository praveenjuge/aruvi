@testable import AruviKit
import Foundation
import Testing

private actor FakeServer: Sender {
    var sent: [Change] = []
    var undone: [String] = []
    var answers: [Result<Outcome, APIError>]
    var delay: Duration?
    init(_ answers: [Result<Outcome, APIError>] = [], delay: Duration? = nil) {
        self.answers = answers
        self.delay = delay
    }
    func send(_ change: Change, files: URL, undoing: String?) async throws(APIError) -> Outcome {
        sent.append(change)
        if let undoing { undone.append(undoing) }
        let answer = answers.isEmpty ? .success(Outcome(activity: "act-\(sent.count)")) : answers.removeFirst()
        if let delay { try? await Task.sleep(for: delay) }
        return try answer.get()
    }
}

struct OutboxTests {
    let folder = FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)", directoryHint: .isDirectory)
    private func pin(_ id: String) -> Change { .update(ids: [id], Patch(pinned: true)) }

    @Test func `changes wait while offline and go out in the order they were made`() async {
        let box = Outbox(folder: folder)
        for id in ["a", "b", "c"] { await box.add(pin(id)) }
        let offline = FakeServer([.failure(.offline)])
        #expect(await box.flush(offline) == false)
        #expect(await box.pending().count == 3)
        // The app was closed in between.
        let later = Outbox(folder: folder)
        let server = FakeServer()
        #expect(await later.flush(server))
        #expect(await server.sent == [pin("a"), pin("b"), pin("c")])
        #expect(await later.pending().isEmpty)
    }

    @Test func `what's done to a new item follows it to the id the server gives`() async {
        let box = Outbox(folder: folder)
        await box.add(.makeFolder(id: "local-folder", name: "Trips", parent: nil, query: nil))
        await box.add(.saveNote(id: "local", note: "Hi", folder: "local-folder"))
        await box.add(pin("local"))
        let server = FakeServer([.success(Outcome(serverId: "F1")), .success(Outcome(serverId: "N1")), .success(Outcome())])
        #expect(await box.flush(server))
        #expect(await server.sent == [.makeFolder(id: "local-folder", name: "Trips", parent: nil, query: nil), .saveNote(id: "local", note: "Hi", folder: "F1"), pin("N1")])
        // And so does a change made after, from a screen that still has the old id.
        await box.add(.trash(ids: ["local"]))
        #expect(await box.pending().map(\.change) == [.trash(ids: ["N1"])])
    }

    @Test func `undo forgets what's waiting, with its file and what followed`() async throws {
        let box = Outbox(folder: folder)
        let file = try box.keep(Data("scan".utf8))
        let save = await box.add(.saveFile(id: "local", file: file, name: "a.pdf", mime: "application/pdf"))
        await box.add(pin("local"))
        await box.undo(save.id)
        #expect(await box.pending().isEmpty)
        #expect(!FileManager.default.fileExists(atPath: folder.appending(path: file).path))
    }

    @Test func `undo asks the server once it has the change`() async {
        let box = Outbox(folder: folder)
        let entry = await box.add(pin("a"))
        let server = FakeServer()
        await box.flush(server)
        await box.undo(entry.id)
        #expect(await box.flush(server))
        #expect(await server.undone == ["act-1"])
    }

    @Test func `a save the server refuses stays until someone decides, and doesn't hold up the rest`() async {
        let box = Outbox(folder: folder)
        let save = await box.add(.saveNote(id: "local", note: "Hi"))
        await box.add(pin("local"))
        await box.add(pin("other"))
        let server = FakeServer([.failure(.refused(status: 400, message: "No room", code: nil))])
        await box.flush(server)
        #expect(await server.sent == [.saveNote(id: "local", note: "Hi"), pin("other")])
        #expect(await box.pending().first?.failure == "No room")
        await box.retry(save.id)
        #expect(await box.flush(server))
        #expect(await server.sent.count == 4)
    }

    @Test func `a change the server refuses is let go`() async {
        let box = Outbox(folder: folder)
        await box.add(pin("gone"))
        #expect(await box.flush(FakeServer([.failure(.refused(status: 404, message: "", code: nil))])))
        #expect(await box.pending().isEmpty)
    }

    @Test func `nothing is lost when the sign-in ends`() async {
        let box = Outbox(folder: folder)
        await box.add(pin("a"))
        #expect(await box.flush(FakeServer([.failure(.signedOut)])) == false)
        #expect(await box.pending().count == 1)
    }

    @Test func `the app and the share sheet never send the same change`() async {
        let app = Outbox(folder: folder, owner: "app"), share = Outbox(folder: folder, owner: "share")
        for id in ["a", "b", "c", "d"] { await app.add(pin(id)) }
        let server = FakeServer(delay: .milliseconds(20))
        async let one = app.flush(server)
        async let two = share.flush(server)
        _ = await (one, two)
        await app.flush(server)
        #expect(await server.sent == ["a", "b", "c", "d"].map(pin))
    }

    @Test func `a change left behind by an app that was closed is sent after a while`() async {
        let dead = Outbox(folder: folder, owner: "dead")
        await dead.add(pin("a"))
        let entry = await dead.pending()[0]
        try? FileManager.default.moveItem(at: folder.appending(path: "\(entry.id).json"), to: folder.appending(path: "\(entry.id).claim-dead.json"))
        #expect(await Outbox(folder: folder).flush(FakeServer()) == false)
        let server = FakeServer()
        #expect(await Outbox(folder: folder, claimLasts: -1).flush(server))
        #expect(await server.sent == [pin("a")])
    }

    @Test func `two flushes at once send everything added meanwhile`() async {
        let box = Outbox(folder: folder)
        await box.add(pin("a"))
        let server = FakeServer(delay: .milliseconds(20))
        async let first = box.flush(server)
        try? await Task.sleep(for: .milliseconds(5))
        await box.add(pin("b"))
        async let second = box.flush(server)
        _ = await (first, second)
        #expect(await server.sent == [pin("a"), pin("b")])
    }
}
