package io.github.tejeshdevdas.dayfold;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.regex.Pattern;

/** URL policy shared by Android intents, main-frame navigation and requests. */
final class Links {
    static final String HOME = "https://tejeshdevdas-py.github.io/dayfold/";
    static final String TODAY = HOME + "#widget";
    static final String CAPTURE = HOME + "#capture";
    private static final String HOST = "tejeshdevdas-py.github.io";
    private static final Pattern PROJECT = Pattern.compile("[a-z0-9]{12,32}\\.supabase\\.co");
    private static final Pattern ASSET = Pattern.compile(
        "/dayfold/(?:vendor/)?[a-zA-Z0-9_-]+\\.(?:css|js|html|woff2|webmanifest|png|svg)");

    private Links() {}

    private static URI secure(String source) {
        if (source == null || source.length() > 8192) return null;
        try {
            URI url = new URI(source);
            // Exact authority also excludes usernames, custom ports and encoded hosts.
            if (!"https".equals(url.getScheme()) || url.getHost() == null ||
                    !url.getHost().equals(url.getRawAuthority())) return null;
            return url;
        } catch (URISyntaxException invalid) {
            return null;
        }
    }

    static String page(String source) {
        URI url = secure(source);
        if (url == null || !HOST.equals(url.getHost())) return null;
        String path = url.getRawPath();
        if (!"/dayfold/".equals(path) && !"/dayfold/index.html".equals(path)) return null;
        String query = url.getRawQuery();
        String fragment = url.getRawFragment();
        if (query != null) {
            // Only a short-lived PKCE code can return through an app link.
            if (fragment != null || !query.matches("code=[A-Za-z0-9_-]{8,256}")) return null;
            return HOME + "?" + query;
        }
        if (fragment == null || fragment.isEmpty()) return HOME;
        if ("widget".equals(fragment)) return TODAY;
        if ("capture".equals(fragment)) return CAPTURE;
        if (fragment.matches("task=[A-Za-z0-9_-]{1,128}")) return HOME + "#" + fragment;
        return null;
    }

    static boolean resource(String source) {
        URI url = secure(source);
        if (url == null) return false;
        String path = url.getRawPath();
        if (HOST.equals(url.getHost())) return ASSET.matcher(path).matches() || page(source) != null;
        return PROJECT.matcher(url.getHost()).matches() &&
                path.matches("/(?:auth|rest|functions|realtime)/v1/[a-zA-Z0-9_/-]+");
    }

    static String browserHost(String source) {
        URI url = secure(source);
        if (url == null) return null;
        String host = url.getHost();
        String path = url.getRawPath();
        if (PROJECT.matcher(host).matches() && "/auth/v1/authorize".equals(path)) return host;
        if ("checkout.stripe.com".equals(host) || "billing.stripe.com".equals(host)) return host;
        if ("github.com".equals(host) && path.startsWith("/tejeshdevdas-py/dayfold/")) return host;
        return null;
    }
}
