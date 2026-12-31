import AruviKit
import Testing

@MainActor struct EditsTests {
    @Test func `asks again when something is saved meanwhile`() async {
        let edits = Edits()
        var library = ["old"], asked = 0
        let shown = await edits.read {
            asked += 1
            let answer = library
            // The server had already answered when this was saved.
            if asked == 1 {
                library.insert("new", at: 0)
                edits.note()
            }
            return answer
        }
        #expect(shown == ["new", "old"])
        #expect(asked == 2)
    }

    @Test func `asks once when nothing changed`() async {
        var asked = 0
        await Edits().read { asked += 1 }
        #expect(asked == 1)
    }

    @Test func `gives up waiting for a quiet moment`() async {
        let edits = Edits()
        var asked = 0
        await edits.read {
            asked += 1
            edits.note()
        }
        #expect(asked == 4)
    }
}
