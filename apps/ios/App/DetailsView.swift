import AruviKit
import SwiftUI

/// What's known about an item, and what can be changed: its note, folder, tags and reminder.
struct DetailsView: View {
    let id: String
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var isEditing = false
    @State private var related: [Item] = []
    @State private var pickedTime: Date?

    var body: some View {
        NavigationStack {
            Form {
                if let item = store.items[id] {
                    if let summary = item.summary, !summary.isEmpty { Section("Summary") { Text(verbatim: summary).textSelection(.enabled) } }
                    Section {
                        NavigationLink {
                            FolderChooser(folders: store.folders, selected: item.folderId, make: { store.move(id, toNew: $0) }) { store.move(id, to: $0) }
                        } label: {
                            LabeledContent {
                                Text(verbatim: item.folderId.map { store.folders.path(of: $0) } ?? String(localized: "None"))
                            } label: { Label("Folder", icon: .folder) }
                        }
                        NavigationLink {
                            TagChooser(known: store.tags.map(\.name), tags: Binding { store.items[id]?.tags.map(\.name) ?? [] } set: { store.setTags($0, on: id) })
                        } label: {
                            LabeledContent {
                                Text(verbatim: item.tags.isEmpty ? String(localized: "None") : item.tags.map(\.name).formatted(.list(type: .and, width: .narrow)))
                            } label: { Label("Tags", icon: .tag) }
                        }
                        reminder(item)
                    }
                    if item.type != .note {
                        Section("Note") {
                            Button { isEditing = true } label: {
                                Text(verbatim: item.note.isEmpty ? String(localized: "Add a note") : item.note).foregroundStyle(item.note.isEmpty ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary)).multilineTextAlignment(.leading)
                            }
                            .wholeRow()
                        }
                    }
                    if let highlights = store.details[id]?.highlights, !highlights.isEmpty {
                        Section("Highlights") {
                            ForEach(highlights) { highlight in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(verbatim: highlight.quote).lineLimit(5)
                                    if !highlight.note.isEmpty { Text(verbatim: highlight.note).font(.subheadline).foregroundStyle(.secondary) }
                                }
                                .swipeActions {
                                    Button("Remove", icon: .trash, role: .destructive) { store.make(.removeHighlight(id: highlight.id, item: id), saying: String(localized: "Highlight removed")) }
                                }
                            }
                        }
                    }
                    if !related.isEmpty {
                        Section("Related") {
                            ForEach(related) { other in NavigationLink { ItemView(id: other.id) } label: { ItemRow(item: other) } }
                        }
                    }
                    Section {
                        LabeledContent("Saved") { Text(Date(millis: item.savedAt), format: .dateTime.day().month().year()) }
                        if let url = item.url { LabeledContent("Address") { Text(verbatim: url).lineLimit(2).textSelection(.enabled) } }
                        if item.type == .link { Button("Fetch again", icon: .refresh) { store.make(.refetch(ids: [id])) } }
                    }
                }
            }
            .boxes()
            .navigationTitle("Details")
            .pageTitle(.small)
            .toolbar { ToolbarItem(placement: .confirmationAction) { DoneButton() } }
            .sheet(isPresented: $isEditing) { if let item = store.items[id] { NoteEditor(item: item) } }
        }
        .presentationDetents([.medium, .large])
        .task { related = (try? await store.client.related(id)) ?? [] }
    }

    @ViewBuilder private func reminder(_ item: Item) -> some View {
        Menu {
            Button("Tomorrow morning") { store.remind(id, at: morning(in: 1)) }
            Button("Next week") { store.remind(id, at: morning(in: 7)) }
            Button("In a month") { store.remind(id, at: morning(in: 30)) }
            Button("Pick a time…") { pickedTime = item.remindAt.map(Date.init(millis:)) ?? morning(in: 1) }
            if item.remindAt != nil { Button("Clear reminder", role: .destructive) { store.remind(id, at: nil) } }
        } label: {
            LabeledContent {
                if let time = item.remindAt { Text(Date(millis: time), format: .dateTime.day().month().hour().minute()) } else { Text("Never") }
            } label: { Label("Remind me", icon: .clock) }
            .contentShape(.rect)
        }
        .wholeRow()
        .foregroundStyle(.primary)
        if let time = pickedTime {
            DatePicker("Time", selection: Binding { time } set: { pickedTime = $0 }, in: Date.now...)
            Button("Set reminder") {
                store.remind(id, at: time)
                pickedTime = nil
            }
            .wholeRow()
        }
    }

    private func morning(in days: Int) -> Date {
        let day = Calendar.current.date(byAdding: .day, value: days, to: .now) ?? .now
        return Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: day) ?? day
    }
}
