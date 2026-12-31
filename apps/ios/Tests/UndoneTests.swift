import AruviKit
import Testing

@MainActor struct UndoneTests {
    private let undone = Undone()
    private let item = Item(id: "b", type: .note, title: "Back")
    private var old: Item {
        var old = item
        old.state = .trashed
        return old
    }

    @Test func `an older answer doesn't take away what came back`() {
        let held = undone.hold(["b": item])
        #expect(undone.over(old) == item)
        #expect(undone.into(["a", "c"], shown: ["a", "b", "c"]) == ["a", "b", "c"])
        undone.release(held)
        #expect(undone.over(old) == old)
        #expect(undone.into(["a", "c"], shown: ["a", "b", "c"]) == ["a", "c"])
    }

    @Test func `an older answer doesn't bring back a save that was undone`() {
        _ = undone.hold(["b": nil])
        #expect(undone.over(item) == nil)
        #expect(undone.into(["a"], shown: ["b", "a"]) == ["a"])
    }
}
