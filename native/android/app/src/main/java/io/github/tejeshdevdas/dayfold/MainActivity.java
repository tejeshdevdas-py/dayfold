package io.github.tejeshdevdas.dayfold;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private FrameLayout surface;
    private WebView planner;
    private String retryTarget = Links.HOME;
    private AlertDialog browserPrompt;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setContentView(R.layout.activity_main);
        surface = findViewById(R.id.surface);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            surface.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets edges = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        findViewById(R.id.retry).setOnClickListener(v -> show(retryTarget));
        String page = target(getIntent());
        if (page == null) {
            finish();
            return;
        }
        show(page);
    }

    private static String target(Intent intent) {
        if (Intent.ACTION_MAIN.equals(intent.getAction())) return Links.HOME;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) return Links.page(intent.getDataString());
        return null;
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String page = target(intent);
        // A launcher tap resumes the existing editor. Widget taps change only
        // the fragment so Dayfold can protect an unfinished draft.
        if (page != null && (!page.equals(Links.HOME) || planner == null)) show(page);
    }

    private void show(String page) {
        if (planner == null) createPlanner();
        retryTarget = page.contains("?") ? Links.HOME : page;
        findViewById(R.id.problem).setVisibility(View.GONE);
        planner.loadUrl(page);
    }

    @SuppressLint("SetJavaScriptEnabled") // The planner needs JS. No Java object is exposed to it.
    private void createPlanner() {
        WebView.setWebContentsDebuggingEnabled(false);
        planner = new WebView(this);
        planner.setSaveEnabled(false);
        WebSettings settings = planner.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setSafeBrowsingEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(planner, false);
        planner.setWebChromeClient(new WebChromeClient());
        planner.setWebViewClient(new Client());
        planner.setDownloadListener((url, agent, disposition, type, length) ->
            Toast.makeText(this, R.string.unsupported, Toast.LENGTH_LONG).show());
        surface.addView(planner, 0, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    private void fail() {
        findViewById(R.id.progress).setVisibility(View.GONE);
        findViewById(R.id.problem).setVisibility(View.VISIBLE);
    }

    private void offerBrowser(String url) {
        String host = Links.browserHost(url);
        if (host == null || isFinishing() || isDestroyed()) return;
        if (browserPrompt != null && browserPrompt.isShowing()) return;
        browserPrompt = new AlertDialog.Builder(this)
            .setMessage(getString(R.string.open_site, host))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.open_browser, (dialog, button) -> {
                Intent browse = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                browse.addCategory(Intent.CATEGORY_BROWSABLE);
                try {
                    startActivity(browse);
                } catch (ActivityNotFoundException blocked) {
                    Toast.makeText(this, R.string.browser_missing, Toast.LENGTH_LONG).show();
                }
            }).show();
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return true;
            String url = request.getUrl().toString();
            if (Links.page(url) != null) return false;
            offerBrowser(url);
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            String url = req.getUrl().toString();
            boolean permitted = req.isForMainFrame()
                ? "GET".equals(req.getMethod()) && Links.page(url) != null
                : Links.resource(url);
            if (permitted) return null;
            return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
            if (Links.page(url) == null) {
                view.stopLoading();
                fail();
                return;
            }
            findViewById(R.id.progress).setVisibility(View.VISIBLE);
        }

        @Override public void onPageFinished(WebView view, String url) {
            findViewById(R.id.progress).setVisibility(View.GONE);
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) fail();
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                                  WebResourceResponse response) {
            if (request.isForMainFrame()) fail();
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            surface.removeView(view);
            view.destroy();
            if (view == planner) {
                planner = null;
                fail();
            }
            return true;
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (planner != null) planner.onResume();
    }

    @Override protected void onPause() {
        if (planner != null) planner.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (browserPrompt != null) browserPrompt.dismiss();
        if (planner != null) {
            surface.removeView(planner);
            planner.destroy();
            planner = null;
        }
        super.onDestroy();
    }
}
