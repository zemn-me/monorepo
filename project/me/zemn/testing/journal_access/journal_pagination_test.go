package selenium_test

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/tebeka/selenium"
	"github.com/zemn-me/monorepo/project/me/zemn/testing/browserhelpers"
)

// Let the whole selection reach local storage before allowing remote confirmation
// to remove any rows. The queue can otherwise drain between two imported files.
func importJournalFiles(t *testing.T, driver *browserhelpers.ClockedBrowser, paths []string) {
	t.Helper()
	if err := driver.ExecuteChromiumCommand("Network.enable", map[string]any{}); err != nil {
		t.Fatal(err)
	}
	if err := driver.ExecuteChromiumCommand("Network.setBlockedURLs", map[string]any{"urls": []string{"*/journal/entries"}}); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.SelectFiles(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", paths); err != nil {
		t.Fatal(err)
	}
	lastRow := fmt.Sprintf("section[aria-label='Local recordings'] > ul > li:nth-child(%d)", len(paths))
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, lastRow); err != nil {
		t.Fatal("selection did not reach the local queue", err)
	}
	if err := driver.ExecuteChromiumCommand("Network.setBlockedURLs", map[string]any{"urls": []string{}}); err != nil {
		t.Fatal(err)
	}
	if err := driver.Advance(15 * time.Second); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByCSSSelector, "section[aria-label='Local recordings']"); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatal("recordings were not confirmed", err)
	}
}

func TestJournalSelectedDayNavigation(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	driver, err := browserhelpers.NewClockedBrowser(nil, "--force-device-scale-factor=1")
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	if err := driver.SetTimezoneOverride("America/Los_Angeles"); err != nil {
		t.Fatal(err)
	}
	root.Path = "/journal"
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject"); err != nil {
		t.Fatal(err)
	}

	// Import distinct dated recordings through the same file picker as a user.
	location, err := time.LoadLocation("America/Los_Angeles")
	if err != nil {
		t.Fatal(err)
	}
	var paths []string
	var dates []time.Time
	// Span three timeline pages to exercise both eager and scroll-driven preloading.
	for index := range 49 {
		audio := browserhelpers.TestWAV()
		audio[len(audio)-8] = byte(index + 100)
		path := filepath.Join(t.TempDir(), fmt.Sprintf("selected-day-%02d.wav", index))
		if err := os.WriteFile(path, audio, 0600); err != nil {
			t.Fatal(err)
		}
		date := time.Date(2010, time.January, index+1, 12, 0, 0, 0, location)
		if err := os.Chtimes(path, date, date); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, path)
		dates = append(dates, date)
	}
	importJournalFiles(t, driver, paths)

	defer func() {
		for index, date := range dates {
			cleanupURL := root
			cleanupURL.Path, cleanupURL.RawQuery = "/journal/day", url.Values{"at": {date.Format(time.RFC3339)}}.Encode()
			if err := driver.Get(cleanupURL.String()); err != nil {
				t.Errorf("open cleanup day %d: %v", index, err)
				continue
			}
			selector := fmt.Sprintf("[role='region'][aria-label='Journal day'] article[id^='entry-']:has(> header time[datetime^='%s'])", date.Format("2006-01-02"))
			entry, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, selector)
			if err != nil {
				t.Errorf("find cleanup recording %d: %v", index, err)
				continue
			}
			summary, err := entry.FindElement(selenium.ByCSSSelector, "summary[aria-label='Recording options']")
			if err != nil {
				t.Error(err)
				continue
			}
			if err := browserhelpers.ClickElementInView(driver, summary); err != nil {
				t.Error(err)
				continue
			}
			remove, err := entry.FindElement(selenium.ByCSSSelector, "[role='slider'][aria-label='Swipe to delete journal entry']")
			if err != nil {
				t.Error(err)
				continue
			}
			if err := remove.SendKeys(selenium.EndKey + selenium.EnterKey); err != nil {
				t.Error(err)
				continue
			}
			if err := browserhelpers.WaitForNoElement(driver, selenium.ByCSSSelector, selector); err != nil {
				t.Errorf("delete cleanup recording %d: %v", index, err)
			}
		}
	}()

	entrySelector := func(index int) string {
		return fmt.Sprintf("[role='region'][aria-label='Journal day'] article[id^='entry-']:has(> header time[datetime^='%s'])", dates[index].Format(time.DateOnly))
	}
	assertSelectedDay := func(index int) {
		t.Helper()
		if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, entrySelector(index)); err != nil {
			t.Fatal(err)
		}
		sections, err := driver.FindElements(selenium.ByCSSSelector, "[role='region'][aria-label='Journal day'] > section")
		if err != nil || len(sections) != 1 {
			t.Fatalf("expected one selected day, got %d: %v", len(sections), err)
		}
		entries, err := driver.FindElements(selenium.ByCSSSelector, "[role='region'][aria-label='Journal day'] article[id^='entry-']:has(> header time)")
		if err != nil || len(entries) != 1 {
			t.Fatalf("selected day mounted neighboring recordings: %d %v", len(entries), err)
		}
		address, err := driver.CurrentURL()
		if err != nil {
			t.Fatal(err)
		}
		link, err := url.Parse(address)
		if err != nil {
			t.Fatal(err)
		}
		at := link.Query().Get("at")
		if instant, err := time.Parse(time.RFC3339Nano, at); err == nil {
			at = instant.In(location).Format(time.DateOnly)
		}
		if link.Path != "/journal/day" || at != dates[index].Format(time.DateOnly) {
			t.Fatalf("selected day lost its linked date: %s %v", address, err)
		}
	}
	visitDay := func(index int) {
		t.Helper()
		root.Path, root.RawQuery = "/journal/day", url.Values{"at": {dates[index].Format(time.RFC3339)}}.Encode()
		if err := driver.Get(root.String()); err != nil {
			t.Fatal(err)
		}
		assertSelectedDay(index)
	}
	// A compact viewport leaves the third page outside the preload buffer.
	if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{
		"width": 390, "height": 300, "deviceScaleFactor": 1, "mobile": false,
	}); err != nil {
		t.Fatal(err)
	}
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	const gallery = "section[aria-label='Journal entries']"
	const oldestTile = gallery + " a:has(time[datetime^='2010-01-01'])"
	if err := browserhelpers.WaitUntil(driver, func(wd selenium.WebDriver) (bool, error) {
		tiles, err := wd.FindElements(selenium.ByCSSSelector, gallery+" ol > li")
		return len(tiles) > 24, err
	}); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatal("second timeline page did not preload before scrolling", err)
	}
	buffered, err := driver.ExecuteScript(`
		const gallery = document.querySelector(arguments[0]);
		const button = gallery.querySelector('button');
		return gallery.querySelectorAll('ol > li').length === 48 &&
			!document.querySelector(arguments[1]) && button && !button.disabled &&
			button.getBoundingClientRect().top > 5 * innerHeight;
	`, []any{gallery, oldestTile})
	if err != nil || buffered != true {
		t.Fatalf("expected two pages at rest with the oldest entry still unloaded: %v %v", buffered, err)
	}
	// Two screens at the new height are beyond four screens at the old height.
	if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{
		"width": 390, "height": 1000, "deviceScaleFactor": 1, "mobile": false,
	}); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.WaitUntil(driver, func(wd selenium.WebDriver) (bool, error) {
		state, err := wd.ExecuteScript(`
			if (document.querySelector(arguments[1])) return 'found';
			const gallery = document.querySelector(arguments[0]);
			const button = gallery?.querySelector('button');
			if (!button || button.textContent.includes('Retry')) {
				const dates = [...(gallery?.querySelectorAll('a time') ?? [])].map(time => time.dateTime);
				return JSON.stringify({control: button?.textContent, count: dates.length, oldest: dates.at(-1)});
			}
			// Leave two screens of entries unread. Reaching the footer would
			// also pass with a fetch that starts too late to hide loading.
			const distance = button.getBoundingClientRect().top - 3 * innerHeight;
			if (distance > 0) window.scrollBy({top: distance, behavior: 'instant'});
			return 'loading';
		`, []any{gallery, oldestTile})
		if err != nil || state == "loading" {
			return false, err
		}
		if state != "found" {
			return false, fmt.Errorf("archive stopped before January 1: %v", state)
		}
		return true, nil
	}); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatal("scrolling did not reveal the January 1 entry", err)
	}
	for _, width := range []int{1280, 390} {
		if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{
			"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": false,
		}); err != nil {
			t.Fatal(err)
		}
		aligned, err := driver.ExecuteScript(`
			const gallery = document.querySelector(arguments[0]);
			const rail = gallery.querySelector('h3 time[datetime="2010-01"]');
			const january = rail.closest('h3').nextElementSibling;
			const tiles = [...january.querySelectorAll('a')];
			const dates = tiles.map(tile => tile.querySelector('time').dateTime.slice(0, 10));
			// Include the trailing gutter on each rectangle so adjacent tiles
			// exactly cover the list, even when the final row has just one tile.
			const bounds = january.getBoundingClientRect();
			const gap = parseFloat(getComputedStyle(january).gap);
			const tileArea = tiles.reduce((area, tile) => {
				const box = tile.getBoundingClientRect();
				return area + (box.width + gap) * (box.height + gap);
			}, 0);
			const listArea = (bounds.width + gap) * (bounds.height + gap);
			return rail.getBoundingClientRect().right <= bounds.left &&
				Math.abs(tileArea / listArea - 1) < 0.001 &&
				tiles.every(tile => {
					const excerpt = tile.querySelector('p');
					if (excerpt?.textContent !== 'Maya and Jo helped define Lantern as a low-pressure way to encounter local stories, with a paper prototype before any software.') return false;
					const box = excerpt.getBoundingClientRect();
					const visibleHeight = Math.min(box.bottom, tile.getBoundingClientRect().bottom) - box.top;
					return visibleHeight + 0.5 >= parseFloat(getComputedStyle(excerpt).lineHeight);
				}) &&
				dates.length === 31 && new Set(dates).size === dates.length &&
				dates[0] === '2010-01-31' && dates.at(-1) === '2010-01-01' &&
				document.documentElement.scrollWidth <= innerWidth;
		`, []any{gallery})
		if err != nil || aligned != true {
			t.Fatalf("January gallery packing, dates, summaries or left rail at %dpx: %v %v", width, aligned, err)
		}
		browserhelpers.SaveNavigationScreenshot(t, driver, fmt.Sprintf("journal-timeline-%d.png", width))
	}
	oldest, err := driver.FindElement(selenium.ByCSSSelector, oldestTile)
	if err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.ClickElementInView(driver, oldest); err != nil {
		t.Fatal(err)
	}
	assertSelectedDay(0)
	visitDay(23)
	visitDay(0)

	// A deep link and each navigation must render only the selected day's content.
	for _, width := range []int{1280, 390} {
		if err := driver.ResizeWindow("", width, 900); err != nil {
			t.Fatal(err)
		}
		if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{
			"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": false,
		}); err != nil {
			t.Fatal(err)
		}
		visitDay(6)
		previous, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "a[aria-label='Previous day']")
		if err != nil {
			t.Fatal(err)
		}
		if err := previous.SendKeys(selenium.EnterKey); err != nil {
			t.Fatal(err)
		}
		assertSelectedDay(5)
		if err := driver.Back(); err != nil {
			t.Fatal(err)
		}
		assertSelectedDay(6)
		if err := driver.Forward(); err != nil {
			t.Fatal(err)
		}
		assertSelectedDay(5)
		next, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "a[aria-label='Next day']")
		if err != nil {
			t.Fatal(err)
		}
		if err := next.SendKeys(selenium.EnterKey); err != nil {
			t.Fatal(err)
		}
		assertSelectedDay(6)
		if err := driver.Refresh(); err != nil {
			t.Fatal(err)
		}
		assertSelectedDay(6)
		if overflow, err := driver.ExecuteScript("return document.documentElement.scrollWidth > innerWidth", nil); err != nil || overflow == true {
			t.Fatalf("selected day overflow at width %d: %v %v", width, overflow, err)
		}
		browserhelpers.SaveNavigationScreenshot(t, driver, fmt.Sprintf("journal-selected-day-%d.png", width))
	}
}
