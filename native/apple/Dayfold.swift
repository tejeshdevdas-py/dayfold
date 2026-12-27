import SwiftUI
import WebKit
import WidgetKit

struct Dialog: Identifiable {
    let id = UUID()
    let text: String
    let answer: (Bool) -> Void
}

@MainActor
final class Planner: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let web: WKWebView
    @Published var loading = true
    @Published var failure = false
    @Published var dialog: Dialog?
    @Published var widgetError = false
    @Published private(set) var previews = UserDefaults.standard.bool(forKey: "widgetPreviews")
    private var revision = 0
    private var pending: Destination?
    private var sending = false

    override init() {
        let config = WKWebViewConfiguration()
        config.limitsNavigationsToAppBoundDomains = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.websiteDataStore = .default()
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        if !previews && TodaySnapshot.file != nil { publish(nil) }
        load()
    }

    func load() {
        loading = true
        failure = false
        web.load(URLRequest(url: HostedSite.home))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Never render another GitHub Pages project or an embedded login page.
        let allowed = action.targetFrame?.isMainFrame == true && HostedSite.trusted(action.request.url)
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, HostedSite.trusted(response.response.url),
              response.response.mimeType == "text/html",
              let http = response.response as? HTTPURLResponse, http.statusCode == 200 else {
            if response.isForMainFrame { failed() }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard HostedSite.trusted(webView.url) else { failed(); return }
        loading = false
        refresh()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed() }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard HostedSite.trusted(webView.url), frame.isMainFrame, dialog == nil else {
            completionHandler(false)
            return
        }
        dialog = Dialog(text: String(message.prefix(1500)), answer: completionHandler)
    }

    private func failed() {
        loading = false
        failure = true
        revision += 1
        sending = false
    }

    func open(_ destination: Destination) {
        pending = destination
        refresh()
    }

    func setPreviews(_ enabled: Bool) {
        revision += 1
        previews = enabled
        UserDefaults.standard.set(enabled, forKey: "widgetPreviews")
        if enabled { refresh() } else { publish(nil) }
    }

    private func publish(_ rows: [TodayTask]?) {
        do {
            if try TodaySnapshot.replace(with: rows) {
                WidgetCenter.shared.reloadTimelines(ofKind: TodaySnapshot.kind)
            }
            widgetError = false
        } catch {
            widgetError = true
        }
    }

    func refresh() {
        guard !failure, !loading, HostedSite.trusted(web.url) else { return }
        if let route = pending, !sending {
            sending = true
            // Only a validated route goes into the page, as structured data.
            // No script message handler or native file API is exposed.
            web.callAsyncJavaScript("""
                if (typeof globalThis.DayfoldWidgetSnapshot !== 'function' ||
                    globalThis.DayfoldWidgetSnapshot() === null) return false;
                location.hash = route;
                return true;
                """, arguments: ["route": route.fragment], in: nil, in: .page) { [weak self] result in
                    guard let self else { return }
                    self.sending = false
                    if case let .success(value) = result, value as? Bool == true, self.pending == route {
                        self.pending = nil
                    }
                }
        }
        guard previews else { return }
        revision += 1
        let ticket = revision
        web.evaluateJavaScript("JSON.stringify(globalThis.DayfoldWidgetSnapshot?.() ?? null)") { [weak self] value, error in
            guard let self, self.previews, self.revision == ticket, HostedSite.trusted(self.web.url) else { return }
            guard error == nil, let text = value as? String, text.utf8.count <= TodaySnapshot.maxBytes,
                  let tasks = try? JSONDecoder().decode([TodayTask].self, from: Data(text.utf8)),
                  TodaySnapshot.valid(tasks) else {
                self.publish(nil)
                return
            }
            self.publish(tasks)
        }
    }
}

#if os(macOS)
struct PlannerSurface: NSViewRepresentable {
    let web: WKWebView
    func makeNSView(context: Context) -> WKWebView { web }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#else
struct PlannerSurface: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#endif

struct PlannerView: View {
    @StateObject private var planner = Planner()
    @State private var preferences = false
    @Environment(\.scenePhase) private var phase

    var body: some View {
        NavigationStack {
            ZStack {
                PlannerSurface(web: planner.web)
                    .opacity(planner.failure ? 0 : 1)
                    .accessibilityHidden(planner.failure)
                if planner.loading { ProgressView("Opening Dayfold…") }
                if planner.failure {
                    ContentUnavailableView {
                        Label("Couldn’t open Dayfold", systemImage: "wifi.slash")
                    } description: {
                        Text("Connect to the internet to load your planner. The first visit needs a connection.")
                    } actions: {
                        Button("Try again") { planner.load() }.buttonStyle(.borderedProminent)
                    }
                }
            }
            .navigationTitle("Dayfold")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    Button { planner.open(.today) } label: { Label("Today", systemImage: "sun.max") }
                    Button { planner.open(.capture) } label: { Label("Quick capture", systemImage: "plus") }
                        .keyboardShortcut("n", modifiers: [.command, .shift])
                    Button { preferences = true } label: {
                        Label("Widget settings", systemImage: "rectangle.grid.2x2")
                    }
                }
            }
        }
        .sheet(isPresented: $preferences) {
            VStack(alignment: .leading, spacing: 18) {
                Text("Today widget").font(.title2.bold())
                Text("Previews show up to five task titles and times. Others who can see your widgets may read them. These details are stored separately on this device and refresh while Dayfold is open.")
                Toggle("Show task previews", isOn: Binding(get: { planner.previews }, set: planner.setPreviews))
                if planner.widgetError {
                    Text("Widget storage is unavailable. Check App Group signing and try again.")
                        .foregroundStyle(.secondary)
                }
                Divider()
                Text("For cloud sync, sign in with an email code. Use the web app in your browser for calendar permissions, downloads and provider sign-in.")
                    .font(.callout).foregroundStyle(.secondary)
                HStack {
                    Link("Open web app", destination: HostedSite.home)
                    Spacer()
                    Button("Done") { preferences = false }.buttonStyle(.borderedProminent)
                }
            }
            .padding(24)
            .frame(idealWidth: 420)
        }
        .alert(item: $planner.dialog) { dialog in
            Alert(title: Text("Dayfold"), message: Text(dialog.text),
                  primaryButton: .default(Text("Confirm")) { dialog.answer(true) },
                  secondaryButton: .cancel { dialog.answer(false) })
        }
        .onOpenURL { url in
            guard let target = Destination(url: url) else { return }
            preferences = false
            planner.open(target)
        }
        .onChange(of: phase) { _, _ in planner.refresh() }
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                planner.refresh()
                do { try await Task.sleep(for: .seconds(4)) } catch { break }
            }
        }
    }
}

@main
struct DayfoldApp: App {
    var body: some Scene {
        #if os(macOS)
        Window("Dayfold", id: "planner") {
            PlannerView().frame(minWidth: 540, minHeight: 520)
        }.defaultSize(width: 1080, height: 760)
        #else
        WindowGroup { PlannerView() }
        #endif
    }
}
