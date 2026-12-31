package selenium_test

import (
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/tebeka/selenium"
	"github.com/zemn-me/monorepo/project/me/zemn/testing/browserhelpers"
)

func TestJournalBrowserSession(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	upstream := root
	proxy := httputil.NewSingleHostReverseProxy(&upstream)
	direct := proxy.Director
	proxy.Director = func(req *http.Request) {
		direct(req)
		req.Host = upstream.Host
	}
	// Keep route data pending until Selenium has inspected the loading feedback.
	var navigationRelease atomic.Pointer[chan struct{}]
	withNavigationPaused := func(inspect func()) {
		release := make(chan struct{})
		navigationRelease.Store(&release)
		defer close(release)
		inspect()
	}
	transport := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if release := navigationRelease.Load(); release != nil && strings.HasSuffix(req.URL.Path, ".data") {
			select {
			case <-*release:
			case <-req.Context().Done():
				return
			}
		}
		proxy.ServeHTTP(w, req)
	}))
	defer transport.Close()
	publicOrigin := transport.URL
	publicURL, err := url.Parse(publicOrigin)
	if err != nil {
		t.Fatal(err)
	}
	root = *publicURL
	root.Path, root.RawQuery = "/journal", "wiki=all"
	driver, err := browserhelpers.NewClockedBrowser(nil, "--ignore-certificate-errors")
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	defer browserhelpers.AssertNoSevereBrowserLogs(t, driver)
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject"); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "section[aria-label='Diary wiki']"); err != nil {
		t.Fatal(err)
	}
	cookies, err := driver.GetCookies()
	if err != nil {
		t.Fatal(err)
	}
	for _, cookie := range cookies {
		if cookie.Name == "__Host-zemn-authorization" {
			t.Fatal("login mirrored the credential to a cookie")
		}
	}
	for _, width := range []int{1280, 390} {
		if err := driver.ResizeWindow("", width, 900); err != nil {
			t.Fatal(err)
		}
		if err := driver.Refresh(); err != nil {
			t.Fatal(err)
		}
		wiki, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "section[aria-label='Diary wiki']")
		if err != nil {
			t.Fatal(err)
		}
		browserhelpers.AssertSharedNavigation(t, driver, publicOrigin, width, withNavigationPaused)
		wiki, err = driver.FindElement(selenium.ByCSSSelector, "section[aria-label='Diary wiki']")
		if err != nil {
			t.Fatal(err)
		}
		if output := os.Getenv("TEST_UNDECLARED_OUTPUTS_DIR"); output != "" {
			shot, err := wiki.Screenshot(false)
			if err != nil {
				t.Fatal(err)
			}
			name := "journal-browser-desktop.png"
			if width == 390 {
				name = "journal-browser-phone.png"
			}
			if err := os.WriteFile(filepath.Join(output, name), shot, 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, "[data-glade-footer] button[aria-label='Log out']"); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForLoginButtonReady(driver); err != nil {
		t.Fatal(err)
	}
	if err := driver.Refresh(); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForLoginButtonReady(driver); err != nil {
		t.Fatal(err)
	}
	if elements, err := driver.FindElements(selenium.ByCSSSelector, "section[aria-label='Diary wiki']"); err != nil || len(elements) != 0 {
		t.Fatal("logout retained private content", err)
	}
}
