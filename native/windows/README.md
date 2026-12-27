# Dayfold for Windows

On Windows 10 or 11 x64, keep all extracted files together and run **Dayfold.exe**. This unsigned WinForms client requires .NET Framework 4.8 and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The first launch needs a connection to [Dayfold](https://tejeshdevdas-py.github.io/dayfold/).

| Action | Shortcut |
| --- | --- |
| Open or focus the main planner | Ctrl+Shift+P |
| Quick Capture | Ctrl+Shift+N |
| Open or focus the always-on-top Today window | Ctrl+Shift+T |
| Reload the current window | Ctrl+Shift+R |

Both windows use the same local planner. Saved data, caches and sessions live under `%LOCALAPPDATA%\Dayfold\WebView2`. This storage is separate from the default browser. Keep a backup before removing it. **Help** opens the user guide, hosted app or runtime installer page in the browser.

The client disables browser permissions, native host objects and web messages. Approved external destinations such as Stripe open in the system browser after confirmation. Use an email code where configured. Browser-based OAuth and email links cannot automatically transfer the browser session to this app. Calendar popups, background web notifications and arbitrary attachment downloads are unsupported. Planner JSON and calendar ICS exports are supported.

## Build from source

Run the following command from the repository root in Windows PowerShell or PowerShell 7.

```powershell
.\native\windows\build.ps1
```

The script downloads [WebView2 SDK 1.0.4443.33](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33), verifies its pinned SHA-256, compiles the client and runs the URI safety checks. Pass `-SdkPath` with a local copy of the original NuGet archive for an offline build. Use `-Destination` to replace the default `native\windows\dist` output folder.

Running `Dayfold.exe --self-test` returns zero for success without starting the browser, accessing a user profile or showing a window. The [Windows CI workflow](../../.github/workflows/windows.yml) uploads the unsigned folder as a build artifact. It does not publish a release.
