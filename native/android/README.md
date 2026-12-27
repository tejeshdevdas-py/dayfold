# Dayfold for Android

This Java Android app opens the [hosted planner](https://tejeshdevdas-py.github.io/dayfold/) in a dedicated WebView. Android 8.0 or later and an up-to-date Android System WebView are required. The first launch needs a connection. After the site finishes caching, reopen it offline to check the device's service worker support.

## Home screen

Long-press the home screen, choose **Widgets** and add **Dayfold shortcuts**. Tap **Today** for the compact planner or **+** for Quick Capture. Both actions work with a signed-out planner. The widget passes fixed links to the app through immutable explicit intents. It contains no account names, task titles, counts, background service or JavaScript bridge.

Local planner data stays in this app's WebView storage between launches, separate from Chrome and other browsers. Do not clear storage or uninstall the app with unsynced tasks. A different signing certificate requires a separate install or uninstall. Debug APKs from different CI runs can have different certificates.

The app requests only Internet access. The WebView restricts navigation to Dayfold's production page, blocks mixed content, local files and content providers, and keeps normal TLS checks. Approved external links require confirmation before opening the browser. OAuth and email-link sign-in need the callback to return to the same WebView that requested it. Where available, use an email code if the browser opens the callback separately. Web Push, calendar popups, file downloads, native reminder scheduling and attachment picking are unsupported in this client. Use the web app for those workflows. No WebView session or payment credential is included in the APK.

## Build and test

Use JDK 17, [Gradle 8.11.1](https://gradle.org/release-checksums/), Android SDK platform 35 and Build Tools 35.0.0. Set `ANDROID_HOME` to the SDK directory. From this directory run

```sh
gradle --no-daemon :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleRelease
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The [Android workflow](../../.github/workflows/android.yml) runs these checks on Ubuntu and uploads a debug APK and unsigned release APK for 14 days. It does not publish an app, use a production signing key or create a release. The unsigned APK needs signing before installation.

For a device smoke test, add a local task, restart the app, and verify that the task survives. Check cold and warm starts from each widget action. Repeat with an unsaved draft open. Confirm that tapping an external link shows the expected hostname and canceling leaves the planner intact. To exercise navigation directly on a test device, run

```sh
adb shell am start -a android.intent.action.VIEW -d 'https://tejeshdevdas-py.github.io/dayfold/#capture' -p io.github.tejeshdevdas.dayfold
adb shell am start -a android.intent.action.VIEW -d 'https://tejeshdevdas-py.github.io/dayfold/#widget' -p io.github.tejeshdevdas.dayfold
```

## Android App Links

The manifest requests HTTPS handling for `/dayfold/` and `/dayfold/index.html`. The app accepts its fixed widget fragments, an existing task ID or a one-time Supabase PKCE code. Widget intents explicitly target the app and require no domain verification. Automatic link routing from other apps also requires [Digital Asset Links verification](https://developer.android.com/training/app-links/verify-applinks).

For a signed production distribution, the domain owner must publish `https://tejeshdevdas-py.github.io/.well-known/assetlinks.json` with the package name `io.github.tejeshdevdas.dayfold`, the production app-signing certificate's SHA-256 fingerprint and the relation `delegate_permission/common.handle_all_urls`. The file belongs at the host root, outside the project subdirectory. Do not authorize temporary debug certificates. Check verification with `adb shell pm get-app-links io.github.tejeshdevdas.dayfold` on Android 12 or later.
