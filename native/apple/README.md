# Dayfold for iPhone, iPad and Mac

Open `Dayfold.xcodeproj` on a Mac with Xcode 16 or newer. The shared **Dayfold** scheme builds the SwiftUI app and embeds its WidgetKit extension. Select an iOS 17+ simulator, iPhone, iPad, or a Mac running macOS 14+. There are no package dependencies.

The app loads the [hosted planner](https://tejeshdevdas-py.github.io/dayfold/) in a persistent WebKit view. A connection is required the first time. Offline availability depends on the web app cache and WebKit storage. Safari and the app have separate local planners. For cloud sync, enter the same email account using a one-time code. The native view blocks external navigations and pop-ups. Use the browser for OAuth, downloads and Web Push.

## Signing and widgets

1. In project Build Settings, set `DAYFOLD_BASE_ID` and `DAYFOLD_GROUP` to identifiers you control. Set your Apple development team on both targets. Register the same App Group for the app and widget extension. [Apple App Groups](https://developer.apple.com/documentation/xcode/configuring-app-groups)
2. Launch the signed app once. Add **Today in Dayfold** or **Quick capture** from the widget gallery. On Mac, use Edit Widgets on the desktop.
3. Open Widget settings from the native toolbar to opt into previews. **Other people who can see your widgets can read task titles and times.** Previews are disabled by default. The shared container holds up to five IDs, titles and times from Today, separate from the encrypted planner. The app removes the snapshot when previews are disabled. The system can retain rendered widget content until its next refresh.
4. While active, Dayfold checks for changed tasks every four seconds and requests an updated timeline only when content changes. The timeline expires at local midnight. Reopen the app to refresh it after midnight. Tap a task to edit it, the background to see Today, or the plus sign to capture a new task. [Widget links](https://developer.apple.com/documentation/widgetkit/linking-to-specific-app-scenes-from-your-widget-or-live-activity)

For another deployment, update `HostedSite` in Snapshot.swift, `WKAppBoundDomains` in App.plist, and the origin checks in Checks.swift together. Permit only the intended HTTPS host and planner path. The app has no native script message handler. It reads a bounded snapshot and passes validated navigation fragments to the page as structured arguments. [WebKit app-bound domains](https://webkit.org/blog/10882/app-bound-domains/)

## Build checks

Run the following commands in this directory on a Mac.

```sh
xcrun swiftc -parse-as-library Snapshot.swift Checks.swift -o "$TMPDIR/dayfold-checks"
"$TMPDIR/dayfold-checks"
bash build.sh
```

The Apple clients workflow checks metadata, snapshot validation, deep links, and both unsigned release builds. It verifies the embedded widget executables and uploads separate iOS Simulator and macOS zip files. These are development artifacts. Device installation and App Group access require appropriate signing. No App Store or notarization operation runs.

Before distribution, test signed builds on each platform. Create a Today task, verify the preview opt-in and deep links, complete the task, switch accounts and disable previews. Confirm no task titles remain after the next widget refresh. Check that Quick capture still opens with previews off.
