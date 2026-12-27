using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Dayfold")]
[assembly: AssemblyProduct("Dayfold")]
[assembly: AssemblyVersion("4.0.0.0")]
[assembly: AssemblyFileVersion("4.0.0.0")]

namespace Dayfold
{
    internal static class Links
    {
        internal const string Home = "https://tejeshdevdas-py.github.io/dayfold/";
        internal const string Today = Home + "#widget";
        internal const string Capture = Home + "#capture";
        internal const string Help = "https://github.com/tejeshdevdas-py/dayfold/#readme";
        internal const string Runtime = "https://developer.microsoft.com/microsoft-edge/webview2/";

        internal static bool IsPage(string value)
        {
            if (value == null || !value.StartsWith(Home, StringComparison.Ordinal)) return false;
            string route = value.Substring(Home.Length);
            return Regex.IsMatch(route, @"\A(?:index\.html)?(?:#(?:widget|capture|task=[a-zA-Z0-9_-]{1,128}))?\z");
        }

        internal static Uri External(string value)
        {
            Uri url;
            if (String.IsNullOrEmpty(value) || value.Length > 8192 || value.IndexOf('\\') >= 0 ||
                !Uri.TryCreate(value, UriKind.Absolute, out url) || url.Scheme != "https" ||
                !url.IsDefaultPort || url.UserInfo.Length != 0 ||
                !value.StartsWith("https://" + url.Host + "/", StringComparison.Ordinal)) return null;
            if (value == Home || value == Runtime || value == Help) return url;
            if (url.Host == "github.com" && url.AbsolutePath.StartsWith("/tejeshdevdas-py/dayfold/", StringComparison.Ordinal)) return url;
            if (url.Host == "checkout.stripe.com" || url.Host == "billing.stripe.com") return url;
            if (Regex.IsMatch(url.Host, @"\A[a-z0-9]{12,32}\.supabase\.co\z") &&
                url.AbsolutePath == "/auth/v1/authorize") return url;
            return null;
        }

        internal static bool IsExport(string source, string path)
        {
            if (source == null || path == null ||
                !Regex.IsMatch(source, @"\Ablob:https://tejeshdevdas-py\.github\.io/[0-9a-fA-F-]{36}\z")) return false;
            return path.EndsWith(".json", StringComparison.OrdinalIgnoreCase) ||
                   path.EndsWith(".ics", StringComparison.OrdinalIgnoreCase);
        }

        internal static bool Test()
        {
            foreach (string value in new[] { Home, Capture, Today, Home + "index.html#task=abc-123" })
                if (!IsPage(value)) return false;
            foreach (string value in new[] { null, "javascript:alert(1)", "file:///C:/test",
                "http://tejeshdevdas-py.github.io/dayfold/", Home + "other", Home + "../dayfold/",
                Home + "?next=evil", Home + "#access_token=test", Home + "#task=../other",
                Home + "#widget\n", "https://tejeshdevdas-py.github.io.evil.test/dayfold/",
                "https://tejeshdevdas-py.github.io@evil.test/dayfold/", "https://checkout.stripe.com:123/test",
                "https://checkout.stripe.com.evil.test/test", "https://evil.test@billing.stripe.com/test",
                "https://example.test/", "https://abcdefghijklmnopqrst.supabase.co/rest/v1/" })
            {
                if (IsPage(value) || External(value) != null) return false;
            }
            foreach (string value in new[] { Help, Runtime, "https://billing.stripe.com/p/session",
                "https://checkout.stripe.com/c/pay", "https://abcdefghijklmnopqrst.supabase.co/auth/v1/authorize?provider=apple" })
                if (IsPage(value) || External(value) == null) return false;
            string blob = "blob:https://tejeshdevdas-py.github.io/01234567-89ab-cdef-0123-456789abcdef";
            return IsExport(blob, "dayfold.json") && IsExport(blob, "dayfold.ics") &&
                   !IsExport(blob, "dayfold.json.exe") && !IsExport("https://evil.test/file", "plan.json");
        }
    }

    internal sealed class PlannerWindow : Form
    {
        private readonly PlannerWindow main;
        private readonly bool mini;
        private readonly Panel content = new Panel();
        private readonly Label status = new Label();
        private readonly Button retry = new Button();
        private PlannerWindow today;
        private WebView2 web;
        private bool promptOpen;
        private string pending;

        internal PlannerWindow(PlannerWindow owner)
        {
            main = owner ?? this;
            mini = owner != null;
            pending = mini ? Links.Today : Links.Home;
            Text = mini ? "Today - Dayfold" : "Dayfold";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            TopMost = mini;
            StartPosition = FormStartPosition.CenterScreen;
            MinimumSize = new Size(360, 420);
            Size available = Screen.PrimaryScreen.WorkingArea.Size;
            ClientSize = new Size(Math.Min(available.Width - 36, mini ? 420 : 1150),
                                  Math.Min(available.Height - 70, mini ? 580 : 770));
            BackColor = Color.White;
            Font = new Font("Segoe UI", 10F);
            AutoScaleMode = AutoScaleMode.Dpi;
            var menu = new MenuStrip { BackColor = Color.FromArgb(245, 248, 255), Padding = new Padding(6) };
            var planner = new ToolStripMenuItem("&Dayfold");
            planner.DropDownItems.Add(Item("Open &planner", Keys.Control | Keys.Shift | Keys.P, main.ShowPlanner));
            planner.DropDownItems.Add(Item("&Quick capture", Keys.Control | Keys.Shift | Keys.N, main.QuickCapture));
            planner.DropDownItems.Add(Item("&Today mini", Keys.Control | Keys.Shift | Keys.T, main.ShowToday));
            planner.DropDownItems.Add(new ToolStripSeparator());
            planner.DropDownItems.Add(Item("&Reload", Keys.Control | Keys.Shift | Keys.R, Reload));
            planner.DropDownItems.Add(Item(mini ? "Close mini" : "Exit", Keys.None, Close));
            menu.Items.Add(planner);
            menu.Items.Add(Item("Quick capture", Keys.None, main.QuickCapture));
            if (!mini) menu.Items.Add(Item("Today mini", Keys.None, main.ShowToday));
            var help = new ToolStripMenuItem("&Help");
            help.DropDownItems.Add(Item("Open Dayfold in browser", Keys.None, () => Browse(Links.Home, false)));
            help.DropDownItems.Add(Item("User guide", Keys.None, () => Browse(Links.Help, false)));
            help.DropDownItems.Add(Item("WebView2 Runtime", Keys.None, () => Browse(Links.Runtime, false)));
            menu.Items.Add(help);
            MainMenuStrip = menu;
            content.Dock = DockStyle.Fill;
            status.Dock = DockStyle.Fill;
            status.TextAlign = ContentAlignment.MiddleCenter;
            status.Padding = new Padding(24);
            status.ForeColor = Color.FromArgb(43, 62, 90);
            retry.Text = "Try again";
            retry.Height = 44;
            retry.Dock = DockStyle.Bottom;
            retry.Click += (sender, args) => StartPlanner();
            content.Controls.Add(status);
            content.Controls.Add(retry);
            Controls.Add(content);
            Controls.Add(menu);
            Shown += (sender, args) => StartPlanner();
        }

        private static ToolStripMenuItem Item(string title, Keys shortcut, Action action)
        {
            var item = new ToolStripMenuItem(title) { ShortcutKeys = shortcut };
            item.Click += (sender, args) => action();
            return item;
        }

        private void ShowPlanner()
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            if (web != null && web.Visible) web.Focus();
        }

        private void ShowToday()
        {
            if (today == null || today.IsDisposed)
            {
                today = new PlannerWindow(this);
                today.Show(this);
            }
            else today.ShowPlanner();
        }

        private void QuickCapture()
        {
            ShowPlanner();
            if (web != null && !status.Visible && web.CoreWebView2 != null)
            {
                web.CoreWebView2.Navigate(Links.Capture);
                return;
            }
            pending = Links.Capture;
            if (retry.Visible) StartPlanner();
        }

        private void Reload()
        {
            if (!retry.Visible && MessageBox.Show(this, "Reload Dayfold? Unsaved edits will be lost.",
                Text, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            StartPlanner();
        }

        private void Later(Action action)
        {
            if (IsHandleCreated && !IsDisposed) BeginInvoke(new Action(delegate {
                if (!IsDisposed) action();
            }));
        }

        private void Browse(string value, bool confirm)
        {
            Uri uri = Links.External(value);
            if (uri == null || promptOpen) return;
            promptOpen = true;
            try
            {
                if (confirm && MessageBox.Show(this, "Continue to " + uri.Host + " in your browser?",
                        Text, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
            }
            catch (Win32Exception)
            {
                MessageBox.Show(this, "Windows could not open your default browser.", Text);
            }
            finally { promptOpen = false; }
        }

        private void Failed(WebView2 view)
        {
            if (IsDisposed || web != view) return;
            if (view != null) view.Visible = false;
            status.Text = "Dayfold could not load. Check your connection and WebView2 Runtime, then retry." +
                          Environment.NewLine + "Your saved planner stays on this device.";
            status.Visible = retry.Visible = true;
        }

        private async void StartPlanner()
        {
            if (web != null)
            {
                content.Controls.Remove(web);
                web.Dispose();
                web = null;
            }
            status.Text = "Opening Dayfold...";
            status.Visible = true;
            retry.Visible = false;
            WebView2 view = null;
            try
            {
                string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                              "Dayfold", "WebView2");
                view = new WebView2 { Dock = DockStyle.Fill, AllowExternalDrop = false };
                web = view;
                content.Controls.Add(view);
                status.BringToFront();
                var environment = await CoreWebView2Environment.CreateAsync(null, profile);
                if (view.IsDisposed || view != web) return;
                await view.EnsureCoreWebView2Async(environment);
                if (view.IsDisposed || view != web) return;
                var core = view.CoreWebView2;
                var settings = core.Settings;
                settings.AreHostObjectsAllowed = false;
                settings.IsWebMessageEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                settings.AreDefaultContextMenusEnabled = false;
                settings.IsBuiltInErrorPageEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsGeneralAutofillEnabled = false;
                settings.IsPasswordAutosaveEnabled = false;
                core.PermissionRequested += (sender, args) => {
                    args.SavesInProfile = false;
                    args.State = CoreWebView2PermissionState.Deny;
                };
                core.FrameNavigationStarting += (sender, args) => args.Cancel = true;
                core.LaunchingExternalUriScheme += (sender, args) => args.Cancel = true;
                core.NavigationStarting += (sender, args) => {
                    if (Links.IsPage(args.Uri)) return;
                    args.Cancel = true;
                    string value = args.Uri;
                    Later(() => Browse(value, true));
                };
                core.NewWindowRequested += (sender, args) => {
                    args.Handled = true;
                    string value = args.Uri;
                    if (value == Links.Today) Later(main.ShowToday);
                    else if (value == Links.Capture) Later(main.QuickCapture);
                    else Later(() => Browse(value, true));
                };
                core.DownloadStarting += (sender, args) => {
                    if (!Links.IsExport(args.DownloadOperation.Uri, args.ResultFilePath)) args.Cancel = true;
                };
                core.ProcessFailed += (sender, args) => {
                    if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                        args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                        Later(() => Failed(view));
                };
                string initial = pending;
                bool firstNavigation = true;
                core.NavigationCompleted += (sender, args) => {
                    if (view != web || view.IsDisposed) return;
                    if (!args.IsSuccess)
                    {
                        if (args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) Failed(view);
                        return;
                    }
                    if (args.HttpStatusCode >= 400) { Failed(view); return; }
                    status.Visible = retry.Visible = false;
                    view.Visible = true;
                    view.BringToFront();
                    view.Focus();
                    bool deferredCapture = firstNavigation && pending == Links.Capture && initial != pending;
                    firstNavigation = false;
                    pending = mini ? Links.Today : Links.Home;
                    if (deferredCapture) Later(main.QuickCapture);
                };
                view.KeyDown += (sender, args) => {
                    if (args.Modifiers != (Keys.Control | Keys.Shift)) return;
                    switch (args.KeyCode)
                    {
                        case Keys.P: Later(main.ShowPlanner); break;
                        case Keys.N: Later(main.QuickCapture); break;
                        case Keys.T: Later(main.ShowToday); break;
                        case Keys.R: Later(Reload); break;
                        default: return;
                    }
                    args.SuppressKeyPress = true;
                };
                core.Navigate(initial);
            }
            catch (Exception) { Failed(view); }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            // This branch creates no Form, user data directory or browser process.
            if (args.Length != 0)
                return args.Length == 1 && args[0] == "--self-test" && Links.Test() ? 0 : 1;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new PlannerWindow(null));
            return 0;
        }
    }
}
