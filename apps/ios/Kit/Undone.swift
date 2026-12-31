/// What was just taken back here. Until the server has taken it in, its answers still have the change, and an item that
/// came back would go and come again, with its menu closing under the finger.
@MainActor public final class Undone {
    private var held: [(id: Int, items: [String: Item?])] = []
    private var count = 0
    public init() {}

    /// Holds items as they are again, or nothing for one that's gone again, until `release`.
    public func hold(_ items: [String: Item?]) -> Int {
        count += 1
        held.append((count, items))
        return count
    }
    public func release(_ id: Int) { held.removeAll { $0.id == id } }

    /// What the server says of an item, unless it was just taken back. Nothing for one that's gone again.
    public func over(_ item: Item) -> Item? { find(item.id) ?? item }

    /// The server's list, with what came back where it's shown now.
    public func into(_ list: [String], shown: [String]) -> [String] {
        var list = list
        for (index, id) in shown.enumerated() where !list.contains(id) {
            if case .some(.some) = find(id) { list.insert(id, at: min(index, list.count)) }
        }
        return list
    }

    private func find(_ id: String) -> Item?? { held.last { $0.items.keys.contains(id) }.flatMap { $0.items[id] } }
}
