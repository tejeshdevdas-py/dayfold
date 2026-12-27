import Foundation

@main
struct Checks {
    static func main() throws {
        precondition(HostedSite.trusted(HostedSite.home))
        precondition(HostedSite.trusted(URL(string: "https://tejeshdevdas-py.github.io/dayfold/index.html#capture")))
        for value in [
            "http://tejeshdevdas-py.github.io/dayfold/",
            "https://tejeshdevdas-py.github.io/other/",
            "https://tejeshdevdas-py.github.io/dayfold/%2e%2e/",
            "https://tejeshdevdas-py.github.io/dayfold/?redirect=elsewhere",
            "https://tejeshdevdas-py.github.io.example/dayfold/",
            "https://name@tejeshdevdas-py.github.io/dayfold/"
        ] { precondition(!HostedSite.trusted(URL(string: value))) }
        for route in [Destination.today, .capture, .task("abc_123-xy")] {
            precondition(Destination(url: route.url) == route)
        }
        for value in ["dayfold://task/../test", "dayfold://task/a%2Fb", "dayfold://today?bad=1",
                      "dayfold://other", "dayfold://capture#extra", "https://example.org"] {
            precondition(Destination(url: URL(string: value)!) == nil)
        }
        let item = TodayTask(id: "valid", title: "Test", time: "14:30")
        precondition(TodaySnapshot.valid([item]))
        precondition(!TodaySnapshot.valid([item, item]))
        precondition(!TodaySnapshot.valid([TodayTask(id: "valid", title: "Test", time: "24:01")]))
        precondition(!TodaySnapshot.valid([TodayTask(id: "../task", title: "Test", time: "")]))
        let rows = (1...6).map { TodayTask(id: String($0), title: "Test", time: "") }
        precondition(!TodaySnapshot.valid(rows))
        let data = try JSONEncoder().encode(TodaySnapshot(date: Date(), tasks: [item]))
        let copy = try JSONDecoder().decode(TodaySnapshot.self, from: data)
        precondition(copy.tasks == [item])
        print("Dayfold widget and origin checks passed")
    }
}
