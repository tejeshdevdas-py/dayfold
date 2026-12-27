package io.github.tejeshdevdas.dayfold;

import org.junit.Test;
import static org.junit.Assert.*;

public final class LinksTest {
    @Test public void opensOnlyKnownPlannerActions() {
        assertEquals(Links.HOME, Links.page(Links.HOME + "index.html"));
        assertEquals(Links.CAPTURE, Links.page(Links.HOME + "index.html#capture"));
        assertEquals(Links.TODAY, Links.page(Links.TODAY));
        assertEquals(Links.HOME + "#task=t-4_1", Links.page(Links.HOME + "#task=t-4_1"));
        assertEquals(Links.HOME + "?code=abc12345", Links.page(Links.HOME + "?code=abc12345"));
        assertNull(Links.page(Links.HOME + "#access_token=no"));
        assertNull(Links.page(Links.HOME + "?code=abc12345&redirect_to=https://outside.test/"));
        assertNull(Links.page(Links.HOME + "#task=%3Cscript%3E"));
        assertNull(Links.page(Links.HOME + "calendar-auth.html"));
        assertNull(Links.page(Links.HOME + "vendor/auth.js"));
    }

    @Test public void rejectsForeignHostsEncodedPathsAndOtherSchemes() {
        String[] cases = {
            null, "javascript:alert(1)", "data:text/html,test", "file:///data/example",
            "content://tejeshdevdas-py.github.io/dayfold/", "http://tejeshdevdas-py.github.io/dayfold/",
            "https://tejeshdevdas-py.github.io@example.test/dayfold/",
            "https://tejeshdevdas-py.github.io.example.test/dayfold/",
            "https://secret@tejeshdevdas-py.github.io/dayfold/",
            "https://tejeshdevdas-py.github.io:444/dayfold/",
            Links.HOME + "../outside/", Links.HOME + "%2e%2e/app.js", Links.HOME + "other/asset.js",
            "https://checkout.stripe.com.example.test/pay", "intent://example.test/"
        };
        for (String value : cases) {
            assertNull(value, Links.page(value));
            assertNull(value, Links.browserHost(value));
            assertFalse(value, Links.resource(value));
        }
    }

    @Test public void confinesResourcesAndHandsApprovedLinksToTheBrowser() {
        assertTrue(Links.resource(Links.HOME + "vendor/auth.js"));
        assertTrue(Links.resource(Links.HOME + "inter.woff2"));
        String api = "https://abcdefghijklmnopqrst.supabase.co/";
        assertTrue(Links.resource(api + "rest/v1/rpc/dayfold_premium"));
        assertTrue(Links.resource(api + "functions/v1/dayfold-billing"));
        assertFalse(Links.resource(api + "storage/v1/object/other"));
        assertNull(Links.page(api + "auth/v1/authorize"));
        assertNotNull(Links.browserHost(api + "auth/v1/authorize?provider=apple"));
        assertEquals("billing.stripe.com", Links.browserHost("https://billing.stripe.com/p/session"));
        assertNull(Links.page("https://billing.stripe.com/p/session"));
        assertNull(Links.browserHost("https://checkout.stripe.com@evil.example.test/"));
    }
}
