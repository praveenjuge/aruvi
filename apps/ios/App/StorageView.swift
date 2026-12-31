import AruviKit
import SwiftUI

/// How much room the library takes on the server, and what this device keeps of it.
struct StorageView: View {
    @Environment(Store.self) private var store
    @State private var kept: Int?

    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        Form {
            if let storage = store.storage {
                Section { total(storage.usage) } footer: { room(storage.usage.room) }
                Section {
                    NavigationLink(value: Navigator.Route.place(.trash)) {
                        LabeledContent { Text("\(storage.usage.trash.count) items · \(storage.usage.trash.bytes.asSize)") } label: { Label("Trash", icon: .trash) }
                    }
                }
                Section {
                    Toggle(isOn: Binding { storage.keepsSnapshots } set: { on in Task { await store.keepSnapshots(on) } }) { Label("Keep page snapshots", icon: .snapshot) }
                } footer: { Text("A copy of each link you save, so it still opens if the page goes away.") }
            } else if store.isOffline {
                Section { Label("Sizes show here once you're online.", icon: .offline).foregroundStyle(.secondary) }
            }
            Section {
                LabeledContent { if let kept { Text(verbatim: kept.asSize) } } label: { Label("On this device", icon: .device) }
            } footer: { Text("Read later and items you've opened are here when you're offline.") }
        }
        .boxes()
        .navigationTitle("Storage")
        .pageTitle(.small)
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        kept = await Task.detached { Disk.shared.size }.value
        await store.loadStorage()
    }

    @ViewBuilder private func room(_ room: StorageUsage.Room) -> some View {
        if let limit = room.limit {
            if room.used >= limit {
                Text("Your room for files is full. Links and notes still save, but new files and page snapshots don't. To make room, delete some items and empty the trash.").foregroundStyle(.red)
            } else {
                Text("Files use \(room.used.asSize) of your \(limit.asSize)")
            }
        }
    }

    private func total(_ usage: StorageUsage) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(usage.total.asSize) used").font(.headline)
            Shares(values: usage.parts.map { Double($0.bytes) }) {
                ForEach(usage.parts, id: \.kind) { part in color(part.kind) }
            }
            .frame(height: 8)
            .background(Color.fill)
            .clipShape(.capsule)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(usage.parts, id: \.kind) { part in
                    HStack(alignment: type.isAccessibilitySize ? .firstTextBaseline : .center, spacing: 8) {
                        Circle().fill(color(part.kind)).frame(width: 8, height: 8)
                        // Side by side, the largest text breaks a size in two.
                        let row = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
                        row {
                            Text(name(part.kind))
                            if !type.isAccessibilitySize { Spacer(minLength: 8) }
                            Text(verbatim: part.bytes.asSize).foregroundStyle(.secondary)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .font(.subheadline)
        }
        .padding(.vertical, 4)
    }

    private func name(_ kind: StorageUsage.Kind) -> LocalizedStringKey {
        switch kind {
        case .files: "Images and PDFs"
        case .snapshots: "Page snapshots"
        case .text: "Page text"
        case .items: "Items and search index"
        }
    }
    private func color(_ kind: StorageUsage.Kind) -> Color {
        switch kind {
        case .files: .accentColor
        case .snapshots: .accentColor.opacity(0.62)
        case .text: .accentColor.opacity(0.34)
        case .items: Color.plain
        }
    }
}

extension Int {
    /// Bytes, the way the system writes them.
    var asSize: String { Int64(self).formatted(.byteCount(style: .file, spellsOutZero: false)) }
}

/// A bar cut up by how big each part is. One with anything in it stays wide enough to see.
private struct Shares: SwiftUI.Layout {
    let values: [Double]

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { proposal.replacingUnspecifiedDimensions() }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let gap = 2.0, least = 3.0
        let shown = values.count { $0 > 0 }
        let room = max(0, bounds.width - gap * Double(max(0, shown - 1)) - least * Double(shown))
        let total = max(1, values.reduce(0, +))
        var x = bounds.minX
        for (view, value) in zip(subviews, values) {
            let width = value > 0 ? least + room * value / total : 0
            view.place(at: CGPoint(x: x, y: bounds.minY), proposal: ProposedViewSize(width: width, height: bounds.height))
            if value > 0 { x += width + gap }
        }
    }
}
