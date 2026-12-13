package selenium_test

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/tebeka/selenium"
	"github.com/tebeka/selenium/log"

	seleniumpkg "github.com/zemn-me/monorepo/go/seleniumutil"
	"github.com/zemn-me/monorepo/project/me/zemn/testing/browserhelpers"
)

func TestOIDCLoginButtonBecomesEnabled(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatalf("could not find frontend root: %v", err)
	}

	driver, err := seleniumpkg.New()
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	defer driver.Close()

	grievancePortal := root
	grievancePortal.Path = "/grievanceportal"
	if err := driver.Get(grievancePortal.String()); err != nil {
		t.Fatalf("navigate grievance portal: %v", err)
	}

	button, err := browserhelpers.WaitForLoginButtonReady(driver, 20*time.Second)
	if err != nil {
		t.Fatalf("login button did not become enabled: %v", err)
	}

	label, err := button.GetAttribute("aria-label")
	if err != nil {
		t.Fatalf("read login button label: %v", err)
	}
	if label != "Authenticate with OIDC" {
		t.Fatalf("unexpected aria-label: got %q", label)
	}

}

func TestExperimentsHydratesAcrossSeasons(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	root.Path = "/experiments"

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Get(root.String())
	if err != nil {
		t.Fatalf("fetch prerendered experiments: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("prerendered experiments returned %s", resp.Status)
	}
	html, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read prerendered experiments: %v", err)
	}
	_, banner, found := strings.Cut(string(html), `data-glade-banner="true"`)
	banner, _, closed := strings.Cut(banner, "</figure>")
	if !found || !closed || !strings.Contains(banner, "background-image:url(/sha256/") || strings.Contains(banner, "<video") {
		t.Fatal("prerendered banner must show the season-neutral placeholder without a video")
	}

	driver, err := seleniumpkg.NewWithChromeCapabilities(selenium.Capabilities{
		"goog:loggingPrefs": map[string]string{"browser": "ALL"},
		"pageLoadStrategy":  "eager",
	})
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	if err := driver.SetTimezoneOverride("Europe/London"); err != nil {
		t.Fatal(err)
	}
	clock, err := seleniumpkg.NewVirtualClock(driver)
	if err != nil {
		t.Fatal(err)
	}
	spring := time.Date(time.Now().UTC().Year(), time.March, 15, 12, 0, 0, 0, time.UTC)
	if err := driver.ExecuteChromiumCommand("Page.addScriptToEvaluateOnNewDocument", map[string]any{
		"source": fmt.Sprintf("setTimeout.clock.setSystemTime(%d)", spring.UnixMilli()),
	}); err != nil {
		t.Fatalf("set browser date: %v", err)
	}
	if err := driver.Get(root.String()); err != nil {
		t.Fatalf("navigate to experiments: %v", err)
	}

	if err := driver.WaitWithTimeout(func(w selenium.WebDriver) (bool, error) {
		if err := clock.Advance(100 * time.Millisecond); err != nil {
			return false, err
		}
		caption, err := w.ExecuteScript(`return document.querySelector('figure[data-glade-banner] figcaption')?.textContent.trim()`, nil)
		return caption == "East Devon AONB", err
	}, 10*time.Second); err != nil {
		entries, _ := driver.Log(log.Browser)
		t.Fatalf("banner did not update to the browser's spring season after hydration: %v; browser log: %v", err, entries)
	}
	link, err := driver.FindElement(selenium.ByCSSSelector, `a[href="/experiments/red-alert"]`)
	if err != nil {
		t.Fatalf("Red Alert link missing after hydration: %v", err)
	}
	if visible, err := link.IsDisplayed(); err != nil || !visible {
		t.Fatalf("Red Alert link not visible after hydration: %v", err)
	}
	entries, err := driver.Log(log.Browser)
	if err != nil {
		t.Fatalf("read browser log: %v", err)
	}
	origin := root.Scheme + "://" + root.Host + "/"
	for _, entry := range entries {
		if entry.Level == log.Severe && strings.HasPrefix(entry.Message, origin) {
			t.Fatalf("browser error at the site origin: %s", entry.Message)
		}
	}

	// The banner is hidden on /experiments. On the homepage, the resolved
	// footage should actually become visible after its first frame loads.
	root.Path = "/"
	if err := driver.Get(root.String()); err != nil {
		t.Fatalf("navigate to homepage: %v", err)
	}
	if err := driver.WaitWithTimeout(func(w selenium.WebDriver) (bool, error) {
		if err := clock.Advance(100 * time.Millisecond); err != nil {
			return false, err
		}
		visible, err := w.ExecuteScript(`
			const banner = document.querySelector('figure[data-glade-banner]');
			const video = banner?.querySelector('video');
			return !!video &&
				banner.querySelector('figcaption')?.textContent.trim() === 'East Devon AONB' &&
				video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
				getComputedStyle(video).opacity === '1';
		`, nil)
		return visible == true, err
	}, 20*time.Second); err != nil {
		t.Fatalf("spring video did not become visible after loading: %v", err)
	}

	if err := driver.ExecuteChromiumCommand("Emulation.setEmulatedMedia", map[string]any{
		"features": []map[string]string{{"name": "prefers-reduced-motion", "value": "reduce"}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := driver.Refresh(); err != nil {
		t.Fatal(err)
	}
	if err := driver.WaitWithTimeout(func(w selenium.WebDriver) (bool, error) {
		if err := clock.Advance(100 * time.Millisecond); err != nil {
			return false, err
		}
		visible, err := w.ExecuteScript(`
			const banner = document.querySelector('figure[data-glade-banner]');
			const poster = banner?.querySelector('img');
			const video = banner?.querySelector('video');
			return !!poster && poster.naturalWidth > 0 && getComputedStyle(poster).opacity === '1' &&
				video?.paused && getComputedStyle(video).opacity === '0';
		`, nil)
		return visible == true, err
	}, 20*time.Second); err != nil {
		t.Fatalf("seasonal poster did not appear with reduced motion: %v", err)
	}
}

func TestFreeCADBookcaseConfigurations(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	root.Path = "/experiments"
	driver, err := seleniumpkg.New()
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	click := func(by, selector string) {
		t.Helper()
		if err := browserhelpers.ClickElementWithRetry(driver, by, selector, 20*time.Second); err != nil {
			t.Fatalf("click %s: %v", selector, err)
		}
	}
	click(selenium.ByLinkText, "FreeCAD designs")
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector,
		`svg[aria-label^="Traveling bookcase"] path[d]`, 20*time.Second); err != nil {
		t.Fatalf("traveling bookcase did not render: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector,
		`input[aria-label="Yaw"]`, 20*time.Second); err != nil {
		t.Fatalf("camera controls did not hydrate: %v", err)
	}
	click(selenium.ByCSSSelector, `#bookcase-design option[value="/experiments/freecad/modular-campaign-bookcase"]`)
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector,
		`svg[aria-label^="Modular campaign bookcase"] path[d]`, 20*time.Second); err != nil {
		t.Fatalf("modular bookcase did not render: %v", err)
	}

	// Physical dimensions depend on the configured assembly, independent of camera rotation.
	const bounds = `return Array.from(document.querySelectorAll('svg [data-measurement] text'), el => el.textContent).join(' ');`
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector,
		`svg [data-measurement] text`, 10*time.Second); err != nil {
		t.Fatal(err)
	}
	assembled, err := driver.ExecuteScript(bounds, nil)
	if err != nil {
		t.Fatal(err)
	}
	click(selenium.ByXPATH, `//button[.="Packed"]`)
	if err := driver.WaitWithTimeout(func(w selenium.WebDriver) (bool, error) {
		packed, err := w.ExecuteScript(bounds, nil)
		return packed != assembled, err
	}, 10*time.Second); err != nil {
		t.Fatalf("packing the bookcase did not change the drawing: %v", err)
	}
	click(selenium.ByCSSSelector, `svg[aria-label^="Modular campaign bookcase"]`)
	const pressed = `section[aria-label="Parts"] button[aria-pressed="true"]:has(> strong)`
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, pressed, 10*time.Second); err != nil {
		t.Fatalf("clicking the model did not select its part in the list: %v", err)
	}
	click(selenium.ByCSSSelector, pressed)
	click(selenium.ByXPATH, `//section[@aria-label="Parts"]//button[strong[starts-with(., "Plinth deck")]]`)
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector,
		`svg g[role="img"][aria-label^="Plinth deck,"] text`, 10*time.Second); err != nil {
		t.Fatalf("selected plinth deck did not have an anchored label: %v", err)
	}

	click(selenium.ByCSSSelector, `#bookcase-design option[value="/experiments/freecad/field-desk"]`)
	root.Path = "/experiments/freecad/field-desk"
	if err := driver.WaitWithTimeout(func(w selenium.WebDriver) (bool, error) {
		current, err := w.CurrentURL()
		return current == root.String(), err
	}, 20*time.Second); err != nil {
		t.Fatalf("selecting the field desk did not open its own page: %v", err)
	}
	if err := driver.Refresh(); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByXPATH, `//h1[.="Folding field desk"]`, 20*time.Second); err != nil {
		t.Fatalf("field desk heading after refresh: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector,
		`svg[aria-label^="Folding field desk"] path[d]`, 20*time.Second); err != nil {
		t.Fatalf("field desk did not render after refresh: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector,
		`a[download="FieldDesk.FCStd"][href^="/sha256/"]`, 10*time.Second); err != nil {
		t.Fatalf("field desk download: %v", err)
	}
}
