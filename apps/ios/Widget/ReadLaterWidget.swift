import AruviKit
import SwiftUI
import WidgetKit

@main struct AruviWidgets: WidgetBundle {
    var body: some Widget { ReadLaterWidget() }
}

/// The newest of Read later, to open from the home screen or the lock screen.
struct ReadLaterWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "later", provider: Reading()) { entry in
            ReadLaterView(entry: entry)
                .environment(\.locale, Language.spoken)
                .tint(Color("AccentColor"))
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("Read later")
        .description("What you saved to read, newest first.")
        .supportedFamilies(Self.families)
    }

    #if os(macOS)
    private static let families: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge]
    #else
    private static let families: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular]
    #endif
}

struct ReadingEntry: TimelineEntry {
    var date = Date.now
    var items: [Item] = []
    var total = 0
    var pictures: [String: PlatformImage] = [:]
    var isSignedIn = true
}

struct Reading: TimelineProvider {
    func placeholder(in context: Context) -> ReadingEntry {
        ReadingEntry(items: (1...6).map { Item(id: "\($0)", type: .link, title: "Something good to read") }, total: 6)
    }
    func getSnapshot(in context: Context, completion: @escaping @Sendable (ReadingEntry) -> Void) {
        Task { completion(context.isPreview && AccountStore.load() == nil ? placeholder(in: context) : await entry()) }
    }
    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<ReadingEntry>) -> Void) {
        Task { completion(Timeline(entries: [await entry()], policy: .after(.now + 1800))) }
    }

    /// What the server has, or else what the app kept.
    private func entry() async -> ReadingEntry {
        guard let account = AccountStore.load() else { return ReadingEntry(isSignedIn: false) }
        let client = Client(account)
        var entry = ReadingEntry()
        if let page = try? await client.items(q: "is:later", limit: 6) {
            (entry.items, entry.total) = (page.items, page.total)
        } else {
            let kept = Disk.shared.library().items.values.filter { $0.state == .active && $0.readLaterAt != nil }.sorted { $0.savedAt > $1.savedAt }
            (entry.items, entry.total) = (Array(kept.prefix(6)), kept.count)
        }
        for item in entry.items { if let address = item.picture { entry.pictures[item.id] = await Pictures.shared.picture(address, for: client, size: 160) } }
        return entry
    }
}

struct ReadLaterView: View {
    let entry: ReadingEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        #if !os(macOS)
        case .accessoryCircular:
            VStack(spacing: 2) {
                IconImage(.later)
                Text(entry.total, format: .number).font(.headline)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Read later")
            .widgetURL(later)
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Label("Read later", icon: .later).font(.caption).widgetAccentable()
                if let item = entry.items.first { Text(verbatim: item.displayTitle ?? "").font(.headline).lineLimit(2) } else { nothing }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(entry.items.first.map(address) ?? later)
        #endif
        case .systemSmall:
            VStack(alignment: .leading, spacing: 8) {
                header
                Spacer(minLength: 0)
                if let item = entry.items.first {
                    thumbnail(item, size: 44)
                    Text(verbatim: item.displayTitle ?? "").font(.subheadline.weight(.semibold)).lineLimit(2)
                } else { nothing }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(entry.items.first.map(address) ?? later)
        default:
            VStack(alignment: .leading, spacing: 8) {
                header
                if entry.items.isEmpty {
                    Spacer(minLength: 0)
                    nothing.frame(maxWidth: .infinity)
                }
                ForEach(entry.items.prefix(family == .systemMedium ? 2 : 6)) { item in
                    Link(destination: address(item)) {
                        HStack(spacing: 12) {
                            thumbnail(item, size: 36)
                            Text(verbatim: item.displayTitle ?? "").font(.subheadline.weight(.medium)).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            .widgetURL(later)
        }
    }

    private let later = URL(string: "aruvi://later")!
    private func address(_ item: Item) -> URL { URL(string: "aruvi://item/\(item.id)") ?? later }

    private var header: some View {
        HStack {
            Label("Read later", icon: .later).font(.subheadline.weight(.semibold)).foregroundStyle(.tint)
            Spacer(minLength: 0)
            if entry.total > 0, family != .systemSmall { Text(entry.total, format: .number).font(.subheadline).foregroundStyle(.secondary) }
        }
    }

    @ViewBuilder private var nothing: some View {
        Group { if entry.isSignedIn { Text("Nothing to read") } else { Text("Sign in first") } }.font(.subheadline).foregroundStyle(.secondary)
    }

    private func thumbnail(_ item: Item, size: CGFloat) -> some View {
        ZStack {
            if let picture = entry.pictures[item.id] {
                Image(platform: picture).resizable().widgetAccentedRenderingMode(.fullColor).scaledToFill()
            } else {
                Color.fill
                IconImage(item.type.icon).foregroundStyle(item.type.color)
            }
        }
        .frame(width: size, height: size)
        .clipShape(.rect(cornerRadius: 8))
        .accessibilityHidden(true)
    }
}
