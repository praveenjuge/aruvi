import SwiftUI
import WidgetKit
@main struct P: WidgetBundle { var body: some Widget { W() } }
struct W: Widget { var body: some WidgetConfiguration { StaticConfiguration(kind: "x", provider: Q()) { _ in Text(verbatim: "") } } }
struct E: TimelineEntry { var date: Date }
struct Q: TimelineProvider {
    func placeholder(in c: Context) -> E { E(date: .now) }
    func getSnapshot(in c: Context, completion: @escaping (E) -> Void) { completion(E(date: .now)) }
    func getTimeline(in c: Context, completion: @escaping (Timeline<E>) -> Void) { completion(Timeline(entries: [], policy: .never)) }
}
