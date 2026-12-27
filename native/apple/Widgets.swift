import SwiftUI
import WidgetKit

struct TodayEntry: TimelineEntry {
    var date: Date
    var tasks: [TodayTask]?

    static let example = TodayEntry(date: Date(), tasks: [
        TodayTask(id: "example1", title: "Plan the day", time: "09:00"),
        TodayTask(id: "example2", title: "Pick up the prints", time: ""),
        TodayTask(id: "example3", title: "Walk the park trail", time: "16:30")
    ])
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry { .example }

    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
        completion(context.isPreview ? .example : TodayEntry(date: Date(), tasks: TodaySnapshot.read()?.tasks))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        let now = Date()
        let current = TodayEntry(date: now, tasks: TodaySnapshot.read()?.tasks)
        // Expire yesterday's list even if the app remains closed overnight.
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1,
                                             to: Calendar.current.startOfDay(for: now)) ?? now.addingTimeInterval(86400)
        let expired = TodayEntry(date: tomorrow, tasks: nil)
        completion(Timeline(entries: [current, expired], policy: .atEnd))
    }
}

struct TodayView: View {
    let entry: TodayEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.dynamicTypeSize) private var typeSize

    var limit: Int {
        if typeSize.isAccessibilitySize { return 1 }
        return family == .systemLarge ? 5 : family == .systemMedium ? 3 : 2
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "sun.max.fill").foregroundStyle(.orange).accessibilityHidden(true)
                Text("Today").font(.headline)
                Spacer()
                Link(destination: Destination.capture.url) {
                    Image(systemName: "plus.circle.fill").font(.title2).foregroundStyle(.blue)
                }.accessibilityLabel("Quick capture")
            }
            if let tasks = entry.tasks {
                if tasks.isEmpty {
                    Label("All clear", systemImage: "checkmark.circle").font(.subheadline)
                }
                ForEach(Array(tasks.prefix(limit))) { task in
                    Link(destination: Destination.task(task.id).url) {
                        HStack(spacing: 6) {
                            Image(systemName: "circle").foregroundStyle(.secondary).accessibilityHidden(true)
                            Text(task.title).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                            if !task.time.isEmpty && family != .systemSmall {
                                Text(task.time).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                            }
                        }.font(.subheadline).privacySensitive()
                    }
                }
            } else {
                Text("Open Dayfold to refresh or enable previews.").font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .widgetURL(Destination.today.url)
        .containerBackground(for: .widget) {
            LinearGradient(colors: [.blue.opacity(0.13), .teal.opacity(0.04)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: TodaySnapshot.kind, provider: Provider()) { entry in
            TodayView(entry: entry)
        }
        .configurationDisplayName("Today in Dayfold")
        .description("See upcoming tasks and jump into your planner.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct CaptureWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "DayfoldCapture", provider: Provider()) { _ in
            VStack(alignment: .leading, spacing: 8) {
                Image(systemName: "plus.circle.fill").font(.largeTitle).foregroundStyle(.white)
                Text("Quick capture").font(.headline).foregroundStyle(.white)
                Text("Dayfold").font(.caption).foregroundStyle(.white.opacity(0.9))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(Destination.capture.url)
            .containerBackground(for: .widget) {
                LinearGradient(colors: [Color(red: 0.12, green: 0.28, blue: 0.75), .indigo],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
            }
        }
        .configurationDisplayName("Quick capture")
        .description("Open Dayfold ready to add tasks.")
        .supportedFamilies([.systemSmall])
    }
}

@main
struct DayfoldWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        CaptureWidget()
    }
}
