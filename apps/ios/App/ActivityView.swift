import AruviKit
import SwiftUI

/// Every change to the library and who made it, newest first, to take back or make again.
struct ActivityView: View {
    @Environment(Store.self) private var store
    @Environment(Navigator.self) private var navigator
    @State private var entries: [ActivityEntry]?
    @State private var next: Int?
    @State private var isLoadingMore = false
    @State private var by: ActivityEntry.Actor?
    @State private var problem: String?

    var body: some View {
        List {
            ForEach(days, id: \.day) { day in
                Section { ForEach(day.entries) { row($0) } } header: { dayName(day.day).textCase(nil) }
            }
            if next != nil { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear).onAppear { Task { await loadMore() } } }
        }
        .boxes()
        // An empty list is white otherwise.
        .scrollContentBackground(.hidden)
        .background(Color(.systemGroupedBackground))
        .overlay {
            if let problem, entries == nil {
                ContentUnavailableView { Label("Something went wrong", icon: .offline) } description: { Text(verbatim: problem) } actions: { Button("Try again") { Task { await load() } } }
            } else if entries == nil {
                ProgressView()
            } else if entries!.isEmpty {
                ContentUnavailableView { Label("Nothing yet", icon: .activity) } description: { Text("Changes by you and your agents show here.") }
            }
        }
        .navigationTitle("Activity")
        .toolbarTitleDisplayMode(navigator.isWide ? .inline : .large)
        .toolbar {
            Menu {
                Picker("Show changes by", selection: $by) {
                    Label("All", icon: .activity).tag(ActivityEntry.Actor?.none)
                    Label("You", icon: .user).tag(ActivityEntry.Actor?.some(.person))
                    Label("Agents", icon: .agent).tag(ActivityEntry.Actor?.some(.agent))
                    Label(verbatim: "Aruvi", icon: .clock).tag(ActivityEntry.Actor?.some(.system))
                }
                .inMenu()
            } label: { Label("Show changes by", icon: .sliders) }
            .accessibilityIdentifier("activity-by")
        }
        .refreshable { await load() }
        .task(id: by) {
            entries = nil
            await load()
        }
    }

    private var days: [(day: Date, entries: [ActivityEntry])] {
        Dictionary(grouping: entries ?? []) { Calendar.current.startOfDay(for: Date(millis: $0.createdAt)) }
            .map { (day: $0.key, entries: $0.value) }.sorted { $0.day > $1.day }
    }

    private func dayName(_ day: Date) -> Text {
        if Calendar.current.isDateInToday(day) { return Text("Today") }
        if Calendar.current.isDateInYesterday(day) { return Text("Yesterday") }
        let isThisYear = Calendar.current.isDate(day, equalTo: .now, toGranularity: .year)
        return Text(day, format: isThisYear ? .dateTime.day().month(.wide) : .dateTime.day().month(.wide).year())
    }

    private func row(_ entry: ActivityEntry) -> some View {
        HStack(alignment: .top, spacing: 12) {
            if let id = entry.itemId { Button { navigator.openDetails(id) } label: { words(entry) }.buttonStyle(.plain) } else { words(entry) }
            if let again = entry.again {
                Button { change(entry) } label: { IconImage(again ? .redo : .undo).frame(width: 44, height: 44).contentShape(.rect) }
                    .buttonStyle(.borderless)
                    .padding(-10)
                    .accessibilityLabel(again ? Text("Redo: \(entry.summary)") : Text("Undo: \(entry.summary)"))
                    .accessibilityIdentifier(again ? "redo-change" : "undo-change")
            }
        }
        .swipeActions { if let again = entry.again { Button(again ? "Redo" : "Undo", icon: again ? .redo : .undo) { change(entry) }.tint(Tone.blue.color) } }
        .contextMenu {
            Group {
                if let id = entry.itemId { Button("Open", icon: .later) { navigator.openDetails(id) } }
                if let again = entry.again { Button(again ? "Redo" : "Undo", icon: again ? .redo : .undo) { change(entry) } }
            }
            .inMenu()
        }
    }

    private func words(_ entry: ActivityEntry) -> some View {
        HStack(alignment: .top, spacing: 12) {
            IconImage(entry.actor.icon).foregroundStyle(entry.actor == .agent ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: entry.summary).foregroundStyle(entry.undoneAt == nil ? .primary : .secondary)
                Text(verbatim: about(entry)).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }

    private func about(_ entry: ActivityEntry) -> String {
        func time(_ at: Millis) -> String { Date(millis: at).formatted(date: .omitted, time: .shortened) }
        let who = switch entry.actor {
        case .person: String(localized: "You")
        case .agent: entry.clientName ?? String(localized: "An agent")
        case .system: entry.clientName ?? "Aruvi"
        }
        return [who, time(entry.createdAt), entry.undoneAt.map { String(localized: "undone \(time($0))") }, entry.reason.map { "“\($0)”" }]
            .compactMap(\.self).joined(separator: " · ")
    }

    private func change(_ entry: ActivityEntry) {
        guard let again = entry.again else { return }
        Task {
            do throws(APIError) {
                try await store.client.takeBack(activity: entry.id, again: again)
                await load()
                await store.refresh()
            } catch { store.toast = .init(text: error.text) }
        }
    }

    /// Reads the newest ones again, and keeps the older ones someone has scrolled to.
    private func load() async {
        let by = by
        do throws(APIError) {
            let page = try await store.client.activity(by: by)
            guard by == self.by else { return }
            let fresh = Set(page.entries.map(\.id)), oldest = page.entries.last?.createdAt ?? 0
            let older = (entries ?? []).filter { !fresh.contains($0.id) && $0.createdAt < oldest }
            entries = page.entries + older
            next = page.nextOffset.map { $0 + older.count }
            problem = nil
        } catch { problem = error.text }
    }

    private func loadMore() async {
        guard let next, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let by = by
        guard let page = try? await store.client.activity(by: by, offset: next), by == self.by else { return }
        let known = Set((entries ?? []).map(\.id))
        entries = (entries ?? []) + page.entries.filter { !known.contains($0.id) }
        self.next = page.nextOffset
    }
}

private extension ActivityEntry {
    /// The item it was about, when it was just one.
    var itemId: String? { itemIds.count == 1 ? itemIds[0] : nil }
    /// Whether what's on offer is to make the change again, and nothing when neither way is.
    var again: Bool? { canRedo ? true : canUndo ? false : nil }
}

private extension ActivityEntry.Actor {
    var icon: Icon {
        switch self {
        case .person: .user
        case .agent: .agent
        case .system: .clock
        }
    }
}
