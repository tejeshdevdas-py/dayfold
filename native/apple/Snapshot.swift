import Foundation

enum HostedSite {
    static let home = URL(string: "https://tejeshdevdas-py.github.io/dayfold/")!

    static func trusted(_ url: URL?) -> Bool {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return parts.scheme == "https" && parts.host == home.host && parts.port == nil &&
            parts.user == nil && parts.password == nil && parts.query == nil &&
            ["/dayfold/", "/dayfold/index.html"].contains(parts.percentEncodedPath)
    }
}

struct TodayTask: Codable, Equatable, Identifiable {
    let id: String
    let title: String
    let time: String

    static func validID(_ value: String) -> Bool {
        !value.isEmpty && value.utf8.count <= 128 &&
        value.utf8.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) ||
            (97...122).contains($0) || $0 == 45 || $0 == 95
        }
    }

    var valid: Bool {
        Self.validID(id) && !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        title.utf16.count <= 500 && (time.isEmpty ||
            (time.utf8.count == 5 && time.range(of: #"^([01]\d|2[0-3]):[0-5]\d$"#, options: .regularExpression) != nil))
    }
}

enum Destination: Equatable {
    case today, capture, task(String)

    var url: URL {
        switch self {
        case .today: return URL(string: "dayfold://today")!
        case .capture: return URL(string: "dayfold://capture")!
        case .task(let id): return URL(string: "dayfold://task/" + id)!
        }
    }

    var fragment: String {
        switch self {
        case .today: return "widget"
        case .capture: return "capture"
        case .task(let id): return "task=" + id
        }
    }

    init?(url: URL) {
        if url == Self.today.url { self = .today }
        else if url == Self.capture.url { self = .capture }
        else if TodayTask.validID(url.lastPathComponent),
                url == Self.task(url.lastPathComponent).url {
            self = .task(url.lastPathComponent)
        } else { return nil }
    }
}

struct TodaySnapshot: Codable {
    let date: Date
    let tasks: [TodayTask]
    static let kind = "DayfoldToday"
    static let maxBytes = 32_768

    static var file: URL? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "DayfoldGroup") as? String else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appendingPathComponent("DayfoldToday.json")
    }

    static func valid(_ rows: [TodayTask]) -> Bool {
        rows.count <= 5 && rows.allSatisfy(\.valid) && Set(rows.map(\.id)).count == rows.count
    }

    static func read() -> TodaySnapshot? {
        guard let file, let data = try? Data(contentsOf: file), data.count <= maxBytes,
              let saved = try? JSONDecoder().decode(Self.self, from: data),
              Calendar.current.isDateInToday(saved.date), valid(saved.tasks) else { return nil }
        return saved
    }

    // The widget never gets planner JSON, account credentials or calendar tokens.
    @discardableResult
    static func replace(with tasks: [TodayTask]?) throws -> Bool {
        guard var url = file else { throw CocoaError(.fileNoSuchFile) }
        guard let tasks, valid(tasks) else {
            if !FileManager.default.fileExists(atPath: url.path) { return false }
            try FileManager.default.removeItem(at: url)
            return true
        }
        if read()?.tasks == tasks { return false }
        let data = try JSONEncoder().encode(Self(date: Date(), tasks: tasks))
        #if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        #else
        try data.write(to: url, options: .atomic)
        #endif
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        try url.setResourceValues(attributes)
        return true
    }
}
