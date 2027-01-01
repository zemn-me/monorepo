package selenium_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/tebeka/selenium"
	"github.com/tebeka/selenium/log"

	seleniumpkg "github.com/zemn-me/monorepo/go/seleniumutil"
	"github.com/zemn-me/monorepo/project/me/zemn/api/itestconfig"
	apiserver "github.com/zemn-me/monorepo/project/me/zemn/api/server"
	"github.com/zemn-me/monorepo/project/me/zemn/testing/browserhelpers"
)

func openJournalDatePicker(t *testing.T, driver selenium.WebDriver) {
	t.Helper()
	picker, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "summary[aria-label='Choose journal date']", 30*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	open, err := driver.ExecuteScript(`return document.querySelector('summary[aria-label="Choose journal date"]').parentElement.open`, nil)
	if err != nil {
		t.Fatal(err)
	}
	if open != true {
		if err := browserhelpers.ClickElementInView(driver, picker); err != nil {
			t.Fatal(err)
		}
	}
}

func clickJournalControl(t *testing.T, driver selenium.WebDriver, selector string) {
	t.Helper()
	element, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, selector, 10*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if err := element.Click(); err != nil {
		browserhelpers.SaveNavigationScreenshot(t, driver, "journal-picker-click-failure.png")
		t.Fatalf("click calendar control %s: %v", selector, err)
	}
}

func browseJournalView(t *testing.T, driver selenium.WebDriver, level string) {
	t.Helper()
	openJournalDatePicker(t, driver)
	if level == "Years" {
		if links, _ := driver.FindElements(selenium.ByCSSSelector, "a[aria-label='Month summary']"); len(links) > 0 {
			clickJournalControl(t, driver, "button[aria-label='Choose month']")
		}
		clickJournalControl(t, driver, "a[aria-label='Year summary']")
	} else if level == "Overview" || level == "Wiki" {
		link, err := driver.FindElement(selenium.ByLinkText, level)
		if err != nil {
			t.Fatal(err)
		}
		if err := browserhelpers.ClickElementInView(driver, link); err != nil {
			t.Fatal(err)
		}
	} else {
		if links, _ := driver.FindElements(selenium.ByCSSSelector, "a[aria-label='Year summary']"); len(links) > 0 {
			clickJournalControl(t, driver, "button[aria-pressed='true']")
		}
		selector := "a[aria-current='date']"
		if level == "Months" {
			selector = "a[aria-label='Month summary']"
		}
		if level == "Weeks" {
			selector = "a[aria-label='Week summary']"
		}
		clickJournalControl(t, driver, selector)
	}
	path := "/journal"
	if level != "Overview" && level != "Wiki" {
		path += "/" + strings.ToLower(strings.TrimSuffix(level, "s"))
	}
	browserhelpers.AssertJournalNavigationAtTop(t, driver, path)
}

func TestJournalEndToEnd(t *testing.T) {
	deployment, err := itestconfig.Load(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	bucket := deployment.Environment["JOURNAL_BUCKET_NAME"]
	logJournalRunnerResources(t)
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatalf("could not find frontend root: %v", err)
	}
	db := dynamodb.NewFromConfig(deployment.AWS)
	table := deployment.Environment["JOURNAL_TABLE_NAME"]
	const pendingEntryID = "00000000-0000-4000-8000-000000000001"
	const failedEntryID = "00000000-0000-4000-8000-000000000002"
	if err := putJournalEntry(t.Context(), db, table, pendingEntryID, apiserver.JournalEntryStatusProcessing); err != nil {
		t.Fatalf("seed processing journal entry: %v", err)
	}
	if err := putJournalEntry(t.Context(), db, table, failedEntryID, apiserver.JournalEntryStatusFailed); err != nil {
		t.Fatalf("seed failed journal entry: %v", err)
	}
	t.Cleanup(func() {
		_ = deleteJournalEntry(context.Background(), db, table, pendingEntryID)
		_ = deleteJournalEntry(context.Background(), db, table, failedEntryID)
	})

	driver, err := seleniumpkg.NewWithChromeCapabilities(
		selenium.Capabilities{"goog:loggingPrefs": map[string]string{"performance": "ALL"}},
		"--use-fake-device-for-media-stream",
		"--use-fake-ui-for-media-stream",
	)
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	defer driver.Close()
	defer func() {
		if t.Failed() {
			logJournalNetworkRequests(t, driver)
		}
	}()
	if err := driver.SetTimezoneOverride("America/Los_Angeles"); err != nil {
		t.Fatalf("set journal browser time zone: %v", err)
	}

	journalURL := root
	journalURL.Path = "/journal"
	if err := driver.Get(journalURL.String()); err != nil {
		t.Fatalf("navigate journal: %v", err)
	}
	if _, err := driver.FindElement(selenium.ByCSSSelector, "[data-glade-layout]"); err != nil {
		t.Fatalf("journal does not use shared site layout: %v", err)
	}
	allowsJournalObjectStorage, err := driver.ExecuteScript(`
		const policy = document.querySelector(
			"meta[http-equiv='Content-Security-Policy']",
		)?.content ?? '';
		const directives = new Map(policy.split(';').map((directive) => {
			const [name, ...sources] = directive.trim().split(/\s+/);
			return [name, new Set(sources)];
		}));
		const regionalS3 = 'https://s3.us-east-1.amazonaws.com';
		return directives.get('connect-src')?.has(regionalS3) === true &&
			directives.get('media-src')?.has(regionalS3) === true;
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal object-storage CSP: %v", err)
	}
	if allowsJournalObjectStorage != true {
		t.Fatalf("journal CSP does not allow direct uploads to and playback from regional S3")
	}
	usesSiteFont, err := driver.ExecuteScript(`
		const page = document.querySelector('[data-glade-content] > main');
		return page !== null &&
			getComputedStyle(page).fontFamily === getComputedStyle(document.body).fontFamily;
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal typography: %v", err)
	}
	if usesSiteFont != true {
		t.Fatalf("journal does not inherit the site typeface")
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
		t.Fatalf("oidc login: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", 30*time.Second); err != nil {
		t.Fatalf("journal did not become writable: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "summary[aria-label='Choose journal date']", 30*time.Second); err != nil {
		t.Fatal(err)
	}

	usesRegularWeight, err := driver.ExecuteScript(`
		const page = document.querySelector('[data-journal-page]');
		if (!page) return 'journal page not found';
		const boldText = [...page.querySelectorAll('*')]
			.filter(element => element.textContent?.trim())
			.filter(element => Number.parseInt(
				getComputedStyle(element).fontWeight,
				10,
			) >= 600)
			.map(element => element.textContent.trim().replace(/\s+/g, ' ').slice(0, 80))
			.slice(0, 5);
		return boldText.length === 0 ? true : JSON.stringify(boldText);
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal text weight: %v", err)
	}
	if usesRegularWeight != true {
		t.Fatalf("journal still contained bold text: %v", usesRegularWeight)
	}
	usesCompactCaptureControls, err := driver.ExecuteScript(`
		const record = document.querySelector("button[aria-label='Record a note']");
		const input = document.querySelector("input[aria-label='Import voice memo']");
		const importControl = input?.closest('label');
		const navigation = document.querySelector("nav[aria-label='Choose journal date']");
		const toolbar = navigation?.closest('[data-journal-toolbar]');
		const checks = {
			found: record !== null && importControl !== null && toolbar !== null,
			iconOnly: record?.textContent.trim() === '' &&
				importControl?.textContent.trim() === '',
			sameToolbar: toolbar?.contains(record) === true &&
				toolbar?.contains(importControl) === true,
			uploadBeforeRecord: Boolean(importControl?.compareDocumentPosition(record) &
				Node.DOCUMENT_POSITION_FOLLOWING),
			rightAligned: Math.abs((toolbar?.getBoundingClientRect().right ?? 0) -
				(record?.getBoundingClientRect().right ?? 0)) < 0.5,
			matchingHeight: Math.abs((record?.getBoundingClientRect().height ?? 0) -
				(importControl?.getBoundingClientRect().height ?? 0)) < 0.5,
			matchingWidth: Math.abs((record?.getBoundingClientRect().width ?? 0) -
				(importControl?.getBoundingClientRect().width ?? 0)) < 0.5,
		};
		return Object.values(checks).every(Boolean) ? true : JSON.stringify(checks);
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal capture controls: %v", err)
	}
	if usesCompactCaptureControls != true {
		t.Fatalf("journal capture controls were not matching right-aligned toolbar icon buttons: %v", usesCompactCaptureControls)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByXPATH, "//nav[@aria-label='Browse journal']/a[@aria-current='page' and normalize-space()='Overview']", 30*time.Second); err != nil {
		t.Fatalf("journal did not default to its overview: %v", err)
	}
	failedEntries, err := driver.FindElements(selenium.ByID, "entry-"+failedEntryID)
	if err != nil {
		t.Fatalf("inspect failed journal entries: %v", err)
	}
	if len(failedEntries) != 1 {
		t.Fatalf("failed journal entry was not displayed in unfinished voice notes")
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "#entry-"+failedEntryID+" [role='alert']", 10*time.Second); err != nil {
		t.Fatalf("processing error was not visible: %v", err)
	}
	_, err = browserhelpers.WaitForElement(
		driver,
		selenium.ByXPATH,
		fmt.Sprintf("//article[@id='entry-%s']//span[@role='status' and @aria-label='Transcribing voice note']", pendingEntryID),
		30*time.Second,
	)
	if err != nil {
		t.Fatalf("existing processing journal entry was not shown: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(
		driver,
		selenium.ByXPATH,
		fmt.Sprintf("//article[@id='entry-%s']/div[@role='status' and @aria-label='Preparing transcript']", pendingEntryID),
		10*time.Second,
	); err != nil {
		t.Fatalf("opened processing journal entry did not show transcription status: %v", err)
	}
	if err := deleteJournalEntry(t.Context(), db, table, failedEntryID); err != nil {
		t.Fatalf("remove failed journal fixture: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByID, "entry-"+failedEntryID, 30*time.Second); err != nil {
		t.Fatal(err)
	}
	if err := deleteJournalEntry(t.Context(), db, table, pendingEntryID); err != nil {
		t.Fatalf("remove processing journal fixture: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(
		driver,
		selenium.ByID,
		"entry-"+pendingEntryID,
		30*time.Second,
	); err != nil {
		t.Fatalf("processing journal entry did not disappear after polling: %v", err)
	}

	// The first memo keeps playing during layout checks and history navigation.
	// Leave enough audio to exercise Pause and Resume after restoring its cursor.
	audio := browserhelpers.SilentWAV(2 * time.Minute)
	file, err := os.CreateTemp(t.TempDir(), "journal-*.wav")
	if err != nil {
		t.Fatalf("create test voice memo: %v", err)
	}
	if _, err := file.Write(audio); err != nil {
		t.Fatalf("write test voice memo: %v", err)
	}
	if err := file.Close(); err != nil {
		t.Fatalf("close test voice memo: %v", err)
	}
	completedYearRecordingTime := time.Date(
		2025,
		time.August,
		13,
		19,
		16,
		0,
		0,
		time.FixedZone("PDT", -7*60*60),
	)
	if err := os.Chtimes(file.Name(), completedYearRecordingTime, completedYearRecordingTime); err != nil {
		t.Fatalf("date test voice memo in a completed year: %v", err)
	}
	secondAudio := append([]byte(nil), audio...)
	secondAudio[len(secondAudio)-1] = 1
	secondFile, err := os.CreateTemp(t.TempDir(), "journal-second-*.wav")
	if err != nil {
		t.Fatalf("create second test voice memo: %v", err)
	}
	if _, err := secondFile.Write(secondAudio); err != nil {
		t.Fatalf("write second test voice memo: %v", err)
	}
	if err := secondFile.Close(); err != nil {
		t.Fatalf("close second test voice memo: %v", err)
	}
	if err := os.Chtimes(secondFile.Name(), completedYearRecordingTime, completedYearRecordingTime); err != nil {
		t.Fatalf("date second test voice memo in a completed year: %v", err)
	}
	thirdAudio := append([]byte(nil), audio...)
	thirdAudio[len(thirdAudio)-2] = 1
	thirdFile, err := os.CreateTemp(t.TempDir(), "journal-third-*.wav")
	if err != nil {
		t.Fatalf("create third test voice memo: %v", err)
	}
	if _, err := thirdFile.Write(thirdAudio); err != nil {
		t.Fatalf("write third test voice memo: %v", err)
	}
	if err := thirdFile.Close(); err != nil {
		t.Fatalf("close third test voice memo: %v", err)
	}
	previousDayRecordingTime := completedYearRecordingTime.AddDate(0, 0, -1)
	if err := os.Chtimes(thirdFile.Name(), previousDayRecordingTime, previousDayRecordingTime); err != nil {
		t.Fatalf("date third test voice memo on the previous day: %v", err)
	}
	fourthAudio := append([]byte(nil), audio...)
	fourthAudio[len(fourthAudio)-3] = 1
	fourthFile, err := os.CreateTemp(t.TempDir(), "journal-fourth-*.wav")
	if err != nil {
		t.Fatalf("create fourth test voice memo: %v", err)
	}
	if _, err := fourthFile.Write(fourthAudio); err != nil {
		t.Fatalf("write fourth test voice memo: %v", err)
	}
	if err := fourthFile.Close(); err != nil {
		t.Fatalf("close fourth test voice memo: %v", err)
	}
	previousMonthRecordingTime := completedYearRecordingTime.AddDate(0, -1, 0)
	if err := os.Chtimes(fourthFile.Name(), previousMonthRecordingTime, previousMonthRecordingTime); err != nil {
		t.Fatalf("date fourth test voice memo in the previous month: %v", err)
	}
	if _, err := driver.ExecuteScript(`
		const transfer = new DataTransfer();
		transfer.items.add(new File([], 'empty.wav', { type: 'audio/wav' }));
		for (const type of ['dragenter', 'dragover', 'drop']) {
			document.dispatchEvent(new DragEvent(type, {
				bubbles: true,
				cancelable: true,
				dataTransfer: transfer,
			}));
		}
	`, nil); err != nil {
		t.Fatalf("submit invalid voice memo: %v", err)
	}
	const staleUploadError = "The audio file is empty."
	if err := browserhelpers.WaitForText(driver, staleUploadError, 10*time.Second); err != nil {
		t.Fatalf("invalid voice memo error: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByXPATH, fmt.Sprintf("//*[normalize-space()='%s']", staleUploadError), 12*time.Second); err != nil {
		t.Fatalf("upload error did not dismiss itself: %v", err)
	}

	if err := dispatchJournalFile(driver, file.Name(), "drop"); err != nil {
		t.Fatalf("drop voice memo: %v", err)
	}
	if err := dispatchJournalFile(driver, file.Name(), "paste"); err != nil {
		t.Fatalf("paste voice memo: %v", err)
	}
	importInput, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", 10*time.Second)
	if err != nil {
		t.Fatalf("find journal import input: %v", err)
	}
	multiple, err := importInput.GetAttribute("multiple")
	if err != nil || multiple != "true" {
		t.Fatalf("journal import input is not multiple: value %q, error %v", multiple, err)
	}
	if err := importInput.SendKeys(strings.Join([]string{
		file.Name(), secondFile.Name(), thirdFile.Name(), fourthFile.Name(),
	}, "\n")); err != nil {
		t.Fatalf("select multiple voice memos: %v", err)
	}
	recentUploads, err := driver.FindElements(selenium.ByXPATH, "//*[normalize-space()='Recent uploads']")
	if err != nil {
		t.Fatalf("inspect default journal view: %v", err)
	}
	if len(recentUploads) != 0 {
		t.Fatalf("default journal view still contained recent uploads")
	}
	if err := waitForJournalSummaryCitations(driver, "Work, friendship, and learning to slow down", 4, 60*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("whole journal overview was not summarized after upload: %v", err)
	}
	for _, level := range []string{"Years", "Months", "Weeks", "Days"} {
		browseJournalView(t, driver, level)
	}
	// Match the navigation budget used elsewhere in this browser suite.
	if err := browserhelpers.WaitForText(driver, "A day that found its own pace", 30*time.Second); err != nil {
		t.Fatalf("multi-entry day summary did not appear after navigation: %v", err)
	}
	if err := driver.Get(journalURL.String()); err != nil {
		t.Fatalf("return to journal before checking scheduled refresh: %v", err)
	}
	browseJournalView(t, driver, "Years")
	yearDate, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[aria-label='Journal year'] header time", 30*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	yearDateText, err := yearDate.Text()
	if err != nil || len(yearDateText) != 4 || strings.Trim(yearDateText, "0123456789") != "" {
		t.Fatalf("journal year date = %q, want a bare four-digit year: %v", yearDateText, err)
	}
	apiBase, err := browserhelpers.APIRoot()
	if err != nil {
		t.Fatalf("journal API root: %v", err)
	}
	apiBase.Path = "/__local/journal/refresh"
	query := apiBase.Query()
	query.Set("at", time.Now().UTC().Format(time.RFC3339))
	apiBase.RawQuery = query.Encode()
	if err := waitForScheduledJournalSummaries(driver, apiBase.String(), 4, 30*time.Second); err != nil {
		t.Fatalf("immediate journal summaries did not survive scheduled refresh: %v", err)
	}
	monthLink, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[aria-label='Journal year'] a[data-journal-period-link='month']", 10*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := driver.ExecuteScript("arguments[0].click()", []any{monthLink}); err != nil {
		t.Fatalf("open a journal month from its year: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal month']", 10*time.Second); err != nil {
		t.Fatalf("journal month browser selection: %v", err)
	}
	if err := browserhelpers.WaitForText(driver, "Experiments in attention", 10*time.Second); err != nil {
		t.Fatalf("journal month route: %v", err)
	}
	browserhelpers.AssertJournalNavigationAtTop(t, driver, "/journal/month")
	monthRegion, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[aria-label='Journal month']", 10*time.Second)
	if err != nil {
		t.Fatalf("selected journal month did not open on arrival: %v", err)
	}
	if _, err := monthRegion.FindElement(selenium.ByCSSSelector, "a[data-journal-period-link='day']"); err != nil {
		t.Fatal("month did not offer days", err)
	}
	openJournalDatePicker(t, driver)
	weekLink, err := driver.FindElement(selenium.ByCSSSelector, "a[aria-label='Week summary']")
	if err != nil {
		t.Fatalf("journal month did not list its weeks: %v", err)
	}
	if _, err := driver.ExecuteScript("arguments[0].click()", []any{weekLink}); err != nil {
		t.Fatalf("open a journal week from its month: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal week']", 10*time.Second); err != nil {
		t.Fatalf("journal week browser selection: %v", err)
	}
	if err := browserhelpers.WaitForText(driver, "Making room for steadier work", 10*time.Second); err != nil {
		t.Fatalf("journal week route: %v", err)
	}
	browserhelpers.AssertJournalNavigationAtTop(t, driver, "/journal/week")
	usesWeeklyDateRange, err := driver.ExecuteScript(`
		const summary = document.querySelector('[aria-label="Journal week"] header');
		const range = summary?.querySelector('span[aria-label]');
		return range !== null &&
			range.textContent.includes('–') &&
			!range.textContent.includes('Week starting') &&
			summary.querySelector('a') === null &&
			summary.querySelector('h2')?.textContent.trim().length > 0;
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal week date range: %v", err)
	}
	if usesWeeklyDateRange != true {
		t.Fatalf("journal week did not use a titled, non-link date range")
	}
	weekRegion, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[aria-label='Journal week']", 10*time.Second)
	if err != nil {
		t.Fatalf("selected journal week did not open on arrival: %v", err)
	}
	dayLink, err := weekRegion.FindElement(selenium.ByCSSSelector, "a[data-journal-period-link='day']")
	if err != nil {
		t.Fatalf("journal week did not list its days: %v", err)
	}
	if _, err := driver.ExecuteScript("arguments[0].click()", []any{dayLink}); err != nil {
		t.Fatalf("open a journal day from its week: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal day']", 10*time.Second); err != nil {
		t.Fatalf("journal day browser selection: %v", err)
	}
	if err := browserhelpers.WaitForText(driver, "A day that found its own pace", 10*time.Second); err != nil {
		t.Fatalf("journal day list route: %v", err)
	}
	browserhelpers.AssertJournalNavigationAtTop(t, driver, "/journal/day")
	if err := waitForJournalRecordingCount(driver, 2, 10*time.Second); err != nil {
		t.Fatalf("journal day timeline did not contain its entries: %v", err)
	}
	openJournalDatePicker(t, driver)
	clickJournalControl(t, driver, "button[aria-label='Choose month']")
	july, err := driver.FindElement(selenium.ByXPATH, "//div[@role='group']//button[normalize-space()='Jul']")
	if err != nil {
		t.Fatal(err)
	}
	if err := july.Click(); err != nil {
		t.Fatal(err)
	}
	clickJournalControl(t, driver, "a[aria-label='Month summary']")
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[aria-label='Journal month'] [data-journal-period-start^='2025-07'] h2", 10*time.Second); err != nil {
		t.Fatal("calendar did not open July summary", err)
	}
	if err := waitForJournalRecordingCount(driver, 0, 10*time.Second); err != nil {
		t.Fatal("month loaded recording players", err)
	}
	openJournalDatePicker(t, driver)
	clickJournalControl(t, driver, "button[aria-label='Choose month']")
	august, err := driver.FindElement(selenium.ByXPATH, "//div[@role='group']//button[@aria-description='Has recordings' and normalize-space()='Aug']")
	if err != nil {
		t.Fatal(err)
	}
	if err := august.Click(); err != nil {
		t.Fatal(err)
	}
	if _, err := driver.FindElement(selenium.ByCSSSelector, "a[aria-label='1 August 2025']:not([aria-description])"); err != nil {
		t.Fatal("empty dates should not have recording indicators", err)
	}
	clickJournalControl(t, driver, "a[aria-label='13 August 2025'][aria-description='Has recordings']")

	if err := waitForJournalRecordingCount(driver, 2, 10*time.Second); err != nil {
		t.Fatal("day selector did not open selected recordings", err)
	}
	if single, err := driver.ExecuteScript(`return document.querySelectorAll('[data-journal-period-start]').length === 1`, nil); err != nil || single != true {
		t.Fatalf("expected a single day: %v %v", single, err)
	}
	previousDay, err := driver.FindElement(selenium.ByCSSSelector, "a[aria-label='Previous day']")
	if err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.ClickElementInView(driver, previousDay); err != nil {
		t.Fatal(err)
	}
	if err := waitForJournalRecordingCount(driver, 1, 10*time.Second); err != nil {
		t.Fatal("previous day retained neighboring recordings", err)
	}
	if err := driver.Back(); err != nil {
		t.Fatal(err)
	}
	if err := waitForJournalRecordingCount(driver, 2, 10*time.Second); err != nil {
		t.Fatal("Back did not restore selected day", err)
	}
	if err := driver.Refresh(); err != nil {
		t.Fatal(err)
	}
	if err := waitForJournalRecordingCount(driver, 2, 10*time.Second); err != nil {
		t.Fatal("reload lost selected day", err)
	}
	for _, width := range []int{1280, 390} {
		if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": false}); err != nil {
			t.Fatal(err)
		}
		if err := driver.ResizeWindow("", width, 900); err != nil {
			t.Fatal(err)
		}
		layout, err := driver.ExecuteScript(`
			const nav = document.querySelector('nav[aria-label="Choose journal date"]');
			return {
				open: nav.querySelector('details').open,
				toolbarHeight: nav.closest('[data-journal-toolbar]').getBoundingClientRect().height,
				pageWidth: document.documentElement.scrollWidth,
				viewportWidth: innerWidth,
				minTargetHeight: Math.min(...Array.from(nav.querySelectorAll(':scope > a, summary'),
					control => control.getBoundingClientRect().height))
			};
		`, nil)
		if err != nil {
			t.Fatal(err)
		}
		bounds := layout.(map[string]any)
		if bounds["open"] != false || bounds["toolbarHeight"].(float64) > 60 ||
			bounds["pageWidth"].(float64) > bounds["viewportWidth"].(float64) || bounds["minTargetHeight"].(float64) < 44 {
			t.Fatalf("compact calendar navigation at %dpx: %v", width, bounds)
		}
		openJournalDatePicker(t, driver)
		browserhelpers.SaveNavigationScreenshot(t, driver, fmt.Sprintf("journal-picker-default-%d.png", width))
		calendarURL, err := driver.CurrentURL()
		if err != nil {
			t.Fatal(err)
		}
		clickJournalControl(t, driver, "button[aria-label='Previous month']")
		julyHeading, err := driver.FindElement(selenium.ByCSSSelector, "button[aria-label='Choose month']")
		if err != nil {
			t.Fatal(err)
		}
		if label, err := julyHeading.Text(); err != nil || !strings.Contains(label, "July 2025") {
			t.Fatalf("previous calendar month: %q %v", label, err)
		}
		clickJournalControl(t, driver, "button[aria-label='Next month']")
		if after, err := driver.CurrentURL(); err != nil || after != calendarURL {
			t.Fatalf("calendar browsing changed the selected page: %q %v", after, err)
		}

		chooseMonth, err := driver.FindElement(selenium.ByCSSSelector, "button[aria-label='Choose month']")
		if err != nil {
			t.Fatal(err)
		}
		if err := chooseMonth.SendKeys(selenium.EnterKey); err != nil {
			t.Fatal(err)
		}
		browserhelpers.SaveNavigationScreenshot(t, driver, fmt.Sprintf("journal-picker-months-%d.png", width))
		chooseYear, err := driver.FindElement(selenium.ByCSSSelector, "button[aria-label='Choose year']")
		if err != nil {
			t.Fatal(err)
		}
		if err := chooseYear.SendKeys(selenium.EnterKey); err != nil {
			t.Fatal(err)
		}
		browserhelpers.SaveNavigationScreenshot(t, driver, fmt.Sprintf("journal-picker-years-%d.png", width))
		year, err := driver.FindElement(selenium.ByXPATH, "//div[@role='group' and @aria-label='Choose a year']//button[@aria-description='Has recordings' and normalize-space()='2025']")
		if err != nil {
			t.Fatal(err)
		}
		if err := year.SendKeys(selenium.EnterKey); err != nil {
			t.Fatal(err)
		}
		month, err := driver.FindElement(selenium.ByXPATH, "//div[@role='group']//button[@aria-description='Has recordings' and normalize-space()='Aug']")
		if err != nil {
			t.Fatal(err)
		}
		if err := month.SendKeys(selenium.EnterKey); err != nil {
			t.Fatal(err)
		}
		if fits, err := driver.ExecuteScript(`const panel = document.querySelector('details[open] div').getBoundingClientRect(); return panel.left >= 0 && panel.right <= innerWidth && [...document.querySelectorAll('details[open] button, details[open] a')].every(element => element.getBoundingClientRect().height >= 44);`, nil); err != nil || fits != true {
			t.Fatalf("calendar layout at %dpx: %v %v", width, fits, err)
		}
		if directory := os.Getenv("TEST_UNDECLARED_OUTPUTS_DIR"); directory != "" {
			shot, err := driver.Screenshot()
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(directory, fmt.Sprintf("journal-date-picker-%d.png", width)), shot, 0600); err != nil {
				t.Fatal(err)
			}
		}
		chooseMonth, err = driver.FindElement(selenium.ByCSSSelector, "button[aria-label='Choose month']")
		if err != nil {
			t.Fatal(err)
		}
		if err := chooseMonth.SendKeys(selenium.EscapeKey); err != nil {
			t.Fatal(err)
		}

		if closed, err := driver.ExecuteScript(`return !document.querySelector('summary[aria-label="Choose journal date"]').parentElement.open && document.activeElement?.getAttribute('aria-label') === 'Choose journal date';`, nil); err != nil || closed != true {
			t.Fatalf("Escape did not dismiss date picker: %v %v", closed, err)
		}

		if directory := os.Getenv("TEST_UNDECLARED_OUTPUTS_DIR"); directory != "" {
			shot, err := driver.Screenshot()
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(directory, fmt.Sprintf("journal-calendar-%d.png", width)), shot, 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := driver.ExecuteChromiumCommand("Emulation.clearDeviceMetricsOverride", map[string]any{}); err != nil {
		t.Fatal(err)
	}
	if err := driver.ResizeWindow("", 1280, 900); err != nil {
		t.Fatal(err)
	}
	usesTimeOnlyEntryHeadings, err := driver.ExecuteScript(`
		const times = [...document.querySelectorAll(
			"article[id^='entry-'] > header > time"
		)];
		return times.length === 2 && times.every(time =>
			time.lang === 'en-GB' &&
			time.textContent === '19:16'
		);
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal entry times: %v", err)
	}
	if usesTimeOnlyEntryHeadings != true {
		t.Fatalf("journal entry headings repeated their parent day")
	}
	visibleEntries, err := driver.ExecuteScript(`
		const entries = [...document.querySelectorAll("article[id^='entry-']")];
		return entries.length === 2 && entries.every(entry =>
			[entry.querySelector('header h3'), entry.querySelector('button[title="Play recording"]')]
				.every(element => element?.checkVisibility())
		);
	`, nil)
	if err != nil || visibleEntries != true {
		t.Fatalf("day should immediately show both recordings and their play buttons: %v %v", visibleEntries, err)
	}
	entrySummaryDates, err := driver.ExecuteScript(`
		const day = document.querySelector(
			'[data-journal-period-start^="2025-08-13"]'
		);
		const entries = [...(day?.querySelectorAll("article[id^='entry-']") ?? [])];
		const dates = entries.map(entry => {
			const entryDate = entry.querySelector(':scope > header > time');
			const summaryDate = entry.querySelector(
				":scope > article header > p > time"
			);
			return {
				entryDateTime: entryDate?.dateTime ?? null,
				entryText: entryDate?.textContent ?? null,
				summaryDateTime: summaryDate?.dateTime ?? null,
				summaryText: summaryDate?.textContent ?? null,
			};
		});
		return {
			dates,
			valid: entries.length === 2 && entries.every(entry => {
				const entryDate = entry.querySelector(':scope > header > time');
				const summaryDate = entry.querySelector(
					":scope > article header > p > time"
				);
				return entryDate !== null &&
					entryDate.dateTime.slice(0, 10) === '2025-08-13' &&
					entryDate.textContent === '19:16' &&
					summaryDate === null;
			}),
		};
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal entry summary dates: %v", err)
	}
	if entrySummaryDates.(map[string]interface{})["valid"] != true {
		t.Fatalf("journal entries repeated their parent date or used the wrong recording time zone: %#v", entrySummaryDates)
	}
	idle, err := driver.ExecuteScript(`
		return document.querySelectorAll('main audio').length === 1 &&
			!document.querySelector('main audio[src], [aria-label="Transcript"], article audio');
	`, nil)
	if err != nil || idle != true {
		t.Fatalf("idle journal loaded recording audio or transcripts: %v %v", idle, err)
	}
	for _, level := range []string{"Weeks", "Months", "Years", "Overview"} {
		browseJournalView(t, driver, level)
	}

	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[data-journal-summary-block]", 10*time.Second); err != nil {
		t.Fatalf("journal hierarchy did not return to its overview summary: %v", err)
	}
	// Read the rendered emphasis atomically while the route finishes replacing its DOM.
	if err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		text, err := wd.ExecuteScript(`return document.querySelector('[data-journal-summary-block] strong')?.innerText`, nil)
		return text == "clearer priorities", err
	}, 10*time.Second); err != nil {
		t.Fatalf("journal summary Markdown emphasis was not rendered: %v", err)
	}

	citationDataValue, err := driver.ExecuteScript(`
		const citations = [...document.querySelectorAll(
			"sup > a[aria-label^='Play source at '][href]"
		)].filter(citation => citation.getClientRects().length > 0);
		const selected = citations.find(citation =>
			citation.dataset.citationEntryId &&
			citation.href.includes('2025-08-13')
		);
		return {
			count: citations.length,
			entryID: selected?.dataset.citationEntryId ?? '',
			firstText: citations[0]?.textContent ?? '',
			href: selected?.href ?? '',
		};
	`, nil)
	if err != nil {
		t.Fatalf("inspect summary citations: %v", err)
	}
	citationData, ok := citationDataValue.(map[string]interface{})
	if !ok {
		t.Fatalf("summary citations returned unexpected data: %#v", citationDataValue)
	}
	citationCount, _ := citationData["count"].(float64)
	firstCitationText, _ := citationData["firstText"].(string)
	firstEntryID, _ := citationData["entryID"].(string)
	firstCitationHref, _ := citationData["href"].(string)
	if citationCount == 0 {
		t.Fatal("summary contained no citations")
	}
	if firstCitationText != "[1]" {
		t.Fatalf("first citation label = %q, want numbered reference [1]", firstCitationText)
	}
	if firstEntryID == "" || firstCitationHref == "" {
		t.Fatalf("year summary did not cite the multi-entry journal day")
	}
	if !strings.Contains(firstCitationHref, "/journal/day?") || !strings.Contains(firstCitationHref, "at=") {
		t.Fatalf("aggregate citation did not link to an individual day: href %q", firstCitationHref)
	}
	focusedCitation, err := driver.ExecuteScript(`
		const citation = [...document.querySelectorAll(
			"sup > a[aria-label^='Play source at '][href]"
		)].find(value =>
			value.href === arguments[0] && value.getClientRects().length > 0
		);
		if (!citation) return false;
		citation.focus();
		return true;
	`, []any{firstCitationHref})
	if err != nil || focusedCitation != true {
		t.Fatalf("focus summary citation: %v", err)
	}
	var citationTooltipText string
	err = driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		value, err := webDriver.ExecuteScript(`
			const citation = [...document.querySelectorAll(
				"sup > a[aria-label^='Play source at '][href]"
			)].find(value =>
				value.href === arguments[0] && value.getClientRects().length > 0
			);
			citation?.blur();
			citation?.focus();
			const tooltipID = citation?.getAttribute('aria-describedby')
				?.split(/\s+/)
				.find(Boolean);
			return tooltipID
				? document.getElementById(tooltipID)?.textContent?.trim() ?? ''
				: '';
		`, []any{firstCitationHref})
		if err != nil {
			return false, err
		}
		citationTooltipText, _ = value.(string)
		return citationTooltipText != "", nil
	}, 10*time.Second)
	if err != nil {
		t.Fatalf("citation tooltip: %v", err)
	}
	quoteStart := strings.Index(citationTooltipText, "“")
	quoteEnd := strings.LastIndex(citationTooltipText, "”")
	if quoteStart <= 0 || quoteEnd <= quoteStart+1 || !strings.Contains(citationTooltipText, "00:00:00") || strings.Contains(citationTooltipText, "00:00:00.0") {
		t.Fatalf("citation tooltip did not show its reference: %q", citationTooltipText)
	}
	visibleReferenceBox, err := driver.FindElements(selenium.ByXPATH, "//footer[.//h4[normalize-space()='References']]")
	if err != nil {
		t.Fatalf("inspect journal reference box: %v", err)
	}
	if len(visibleReferenceBox) != 0 {
		t.Fatalf("journal summary still rendered a separate References box")
	}
	// The local server deliberately gives playback URLs a short lifetime. Let
	// the cached URL expire before following the citation so this exercises the
	// same renewal path as an old production journal tab. Look the link up in
	// the click script because journal query updates may replace its DOM node.
	if err := driver.ExecuteChromiumCommand("Network.emulateNetworkConditionsByRule", map[string]any{
		"offline": false,
		"matchedNetworkConditions": []map[string]any{{
			"urlPattern": "*/" + bucket + "/entries/*/source*", "latency": 1500,
			"downloadThroughput": -1, "uploadThroughput": -1,
		}},
	}); err != nil {
		t.Fatalf("apply journal playback latency: %v", err)
	}
	time.Sleep(9 * time.Second)
	clickedCitation, err := driver.ExecuteScript(`
		const citation = [...document.querySelectorAll(
			"sup > a[aria-label^='Play source at '][href]"
		)].find(value => value.href === arguments[0]);
		if (!citation) return false;
		citation.click();
		return true;
	`, []any{firstCitationHref})
	if err != nil || clickedCitation != true {
		t.Fatalf("play first summary citation: %v", err)
	}
	if err := waitForExclusiveJournalAudioPlayback(driver, firstEntryID, 10*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("first cited journal audio did not play exclusively: %v", err)
	}
	audioSource, err := driver.ExecuteScript(`
		const audio = [...document.querySelectorAll('audio[data-entry-id]')]
			.find(value => value.dataset.entryId === arguments[0]);
		return audio?.currentSrc ?? '';
	`, []any{firstEntryID})
	if err != nil {
		t.Fatalf("inspect journal audio source: %v", err)
	}
	source, _ := audioSource.(string)
	playbackURL, err := url.Parse(source)
	if err != nil || playbackURL.Path != "/"+bucket+"/entries/"+firstEntryID+"/source" || playbackURL.Query().Get("X-Amz-Expires") != "8" || playbackURL.Query().Get("X-Amz-Signature") == "" {
		t.Fatal("journal playback did not use a short-lived presigned S3 source")
	}
	if err := waitForCurrentlySpokenTranscript(driver, firstEntryID, 10*time.Second); err != nil {
		t.Fatalf("first playing transcript was not highlighted: %v", err)
	}
	if err := waitForCenteredJournalTranscript(driver, firstEntryID, 10*time.Second); err != nil {
		t.Fatalf("currently spoken journal transcript segment was not centered: %v", err)
	}
	if err := waitForJournalAudioAdvance(driver, firstEntryID, 2750*time.Millisecond, 8*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("journal audio did not advance continuously while updating its URL: %v", err)
	}
	if err := waitForJournalAudioStallRecovery(driver, firstEntryID, 3*time.Second, 12*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("journal audio did not recover from a playback stall: %v", err)
	}
	originalAudio, err := driver.FindElement(selenium.ByCSSSelector, "audio[data-entry-id]")
	if err != nil {
		t.Fatal(err)
	}
	player, err := driver.FindElement(selenium.ByCSSSelector, "section[aria-label='Journal player']")
	if err != nil {
		t.Fatal(err)
	}
	for _, width := range []int{1440, 390, 1440} {
		if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{
			"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": false,
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := driver.ExecuteScript("window.scrollTo({top: 320, behavior: 'instant'})", nil); err != nil {
			t.Fatal(err)
		}
		err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
			result, err := wd.ExecuteScript(`
				const [player, audio, wide] = arguments;
				const panel = player.getBoundingClientRect();
				const toolbar = document.querySelector('[data-journal-toolbar]').getBoundingClientRect();
				const transcript = player.querySelector('[aria-label="Transcript"]').getBoundingClientRect();
				if (document.querySelector('main audio') !== audio || document.querySelectorAll('section[aria-label="Journal player"]').length !== 1 ||
					document.documentElement.scrollWidth > innerWidth || panel.top < 0 || panel.bottom > innerHeight + 1) return false;
				return wide
					? panel.right < toolbar.left && transcript.height > innerHeight / 2 && toolbar.top < panel.bottom
					: panel.bottom <= toolbar.top + 1 && transcript.height < innerHeight / 4;
			`, []any{player, originalAudio, width > 1000})
			return result == true, err
		}, 10*time.Second)
		if err != nil {
			browserhelpers.SaveNavigationScreenshot(t, driver, "journal-reader-layout-failure.png")
			bounds, _ := driver.ExecuteScript(`return [...document.querySelectorAll('section[aria-label="Journal player"], [aria-label="Transcript"], [data-journal-toolbar]')].map(e => [e.getAttribute('aria-label'), e.getBoundingClientRect().toJSON()])`, nil)
			t.Fatalf("shared player layout after scrolling at %dpx: %v, bounds: %v", width, err, bounds)
		}
		browserhelpers.SaveNavigationScreenshot(t, driver, fmt.Sprintf("journal-reader-%d.png", width))
	}
	if err := driver.ExecuteChromiumCommand("Emulation.clearDeviceMetricsOverride", map[string]any{}); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForElement(
		driver,
		selenium.ByCSSSelector,
		fmt.Sprintf("[data-journal-transcript='%s']", firstEntryID),
		10*time.Second,
	); err != nil {
		t.Fatalf("linked citation transcript: %v", err)
	}
	// Navigate to the newer day without retaining the cited day in the DOM.
	newerDays, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "a[aria-label='Next day']", 10*time.Second)
	if err != nil {
		t.Fatalf("find newer days after following a citation: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, newerDays); err != nil {
		t.Fatalf("browse newer days after following a citation: %v", err)
	}
	if err := waitForJournalRecordingCount(driver, 2, 10*time.Second); err != nil {
		t.Fatalf("next day did not replace the selected recordings: %v", err)
	}
	persisted, err := driver.ExecuteScript(`
		return arguments[0] === document.querySelector('main audio') &&
			arguments[0].dataset.entryId === arguments[1] &&
			document.querySelectorAll('[aria-label="Transcript"]').length === 1 &&
			document.querySelector('[aria-label="Transcript"]').dataset.journalTranscript === arguments[1];
	`, []any{originalAudio, firstEntryID})
	if err != nil || persisted != true {
		t.Fatalf("changing days replaced the shared player or transcript: %v %v", persisted, err)
	}
	structuredTranscripts, err := driver.ExecuteScript(`
		const transcripts = [...document.querySelectorAll(
			'[data-journal-transcript]'
		)];
		return transcripts.length === 1 && transcripts.every(transcript => {
			const text = transcript.querySelector('[data-journal-transcript-text]');
			const paragraphs = text?.querySelectorAll(':scope > p');
			return text !== null &&
				text.querySelector('ol, li') === null &&
				(paragraphs?.length ?? 0) > 0 &&
				[...paragraphs].every(paragraph => {
					const timestamp = paragraph.querySelector(
						':scope > a[data-journal-transcript-paragraph]'
					);
					const firstSegment = paragraph.querySelector(
						':scope > span a[data-journal-transcript-segment]'
					);
					return paragraph.querySelectorAll(':scope > span').length > 0 &&
						/^\d{2}:\d{2}:\d{2}$/.test(timestamp?.textContent ?? '') &&
						timestamp?.getAttribute('href') ===
							firstSegment?.getAttribute('href');
				});
		});
	`, nil)
	if err != nil {
		t.Fatalf("inspect paragraph-separated journal transcripts: %v", err)
	}
	if structuredTranscripts != true {
		t.Fatalf("journal transcripts did not use linked, timestamped paragraphs")
	}
	var secondEntryID string
	dayCitations, err := driver.FindElements(selenium.ByCSSSelector, "sup > a[aria-label^='Play source at '][href]")
	if err != nil {
		t.Fatalf("individual day citations: %v", err)
	}
	for _, citation := range dayCitations {
		entryID, err := citation.GetAttribute("data-citation-entry-id")
		if err != nil {
			t.Fatalf("read individual day citation target: %v", err)
		}
		if entryID != "" && entryID != firstEntryID {
			secondEntryID = entryID
			break
		}
	}
	if secondEntryID == "" {
		t.Fatalf("individual day citations did not address the second journal entry")
	}
	clickJournalControl(t, driver, "#entry-"+secondEntryID+" button[title='Play recording']")
	secondTranscript, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, fmt.Sprintf("[data-journal-transcript='%s']", secondEntryID), 10*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	secondTranscriptSegment, err := secondTranscript.FindElement(selenium.ByCSSSelector, "a[data-journal-transcript-segment]")
	if err != nil {
		t.Fatalf("find second journal transcript segment: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, secondTranscriptSegment); err != nil {
		t.Fatalf("play second journal transcript segment: %v", err)
	}
	if err := waitForExclusiveJournalAudioPlayback(driver, secondEntryID, 10*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("tapping transcript text did not play its audio exclusively: %v", err)
	}
	if err := waitForCurrentlySpokenTranscript(driver, secondEntryID, 10*time.Second); err != nil {
		t.Fatalf("second playing transcript was not highlighted: %v", err)
	}
	if err := driver.Back(); err != nil {
		t.Fatalf("navigate back to first cited journal audio: %v", err)
	}
	if err := driver.Back(); err != nil {
		t.Fatal(err)
	}
	if err := waitForExclusiveJournalAudioPlayback(driver, firstEntryID, 10*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("Back did not restore the first cited journal audio: %v", err)
	}
	const playerButton = "section[aria-label='Journal player'] button"
	const pauseButton = playerButton + "[aria-label='Pause recording']:has(svg[data-icon='pause'])"
	const playButton = playerButton + "[aria-label='Play recording']:has(svg[data-icon='play'])"
	clickJournalControl(t, driver, pauseButton)
	if err := journalAudioRemainsPaused(driver, firstEntryID, time.Second); err != nil {
		t.Fatalf("paused journal audio restarted from URL state: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByCSSSelector, "[data-journal-currently-spoken]", 10*time.Second); err != nil {
		t.Fatalf("paused journal transcript remained highlighted: %v", err)
	}
	pausedAt, err := driver.ExecuteScript("return arguments[0].currentTime", []any{originalAudio})
	if err != nil {
		t.Fatal(err)
	}
	clickJournalControl(t, driver, playButton)
	if err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		result, err := wd.ExecuteScript("return !arguments[0].paused && arguments[0].currentTime > arguments[1]", []any{originalAudio, pausedAt})
		return result == true, err
	}, 5*time.Second); err != nil {
		t.Fatalf("player did not resume the recording from %v: %v", pausedAt, err)
	}
	clickJournalControl(t, driver, pauseButton)
	// Browser media controls can resume the element independently of the widget.
	if _, err := driver.ExecuteScript("return arguments[0].play()", []any{originalAudio}); err != nil {
		t.Fatalf("resume through the browser media API: %v", err)
	}
	clickJournalControl(t, driver, pauseButton)
	paused, err := driver.ExecuteScript("return arguments[0].paused", []any{originalAudio})
	if err != nil || paused != true {
		t.Fatalf("widget did not pause browser-initiated playback: %v, %v", paused, err)
	}
	options, err := driver.FindElement(selenium.ByCSSSelector, "#entry-"+firstEntryID+" summary[aria-label='Recording options']")
	if err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.ClickElementInView(driver, options); err != nil {
		t.Fatal(err)
	}
	deleteThumb, err := browserhelpers.WaitForElement(
		driver,
		selenium.ByCSSSelector,
		fmt.Sprintf("button[data-journal-delete-thumb='%s'][role='slider']", firstEntryID),
		10*time.Second,
	)
	if err != nil {
		t.Fatalf("completed journal entry did not have a swipe-to-delete control: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, deleteThumb); err != nil {
		t.Fatalf("click swipe-to-delete thumb: %v", err)
	}
	if err := journalRecordingCountRemains(driver, 1, time.Second); err != nil {
		t.Fatalf("ordinary click deleted a journal entry: %v", err)
	}
	if _, err := driver.ExecuteScript(`
		const thumb = arguments[0];
		const track = thumb.closest('[data-journal-delete-track]');
		const bounds = track.getBoundingClientRect();
		const options = {
			bubbles: true,
			cancelable: true,
			clientX: bounds.left + 22,
			isPrimary: true,
			pointerId: 42,
			pointerType: 'touch',
		};
		thumb.dispatchEvent(new PointerEvent('pointerdown', options));
		options.clientX = bounds.right - 2;
		thumb.dispatchEvent(new PointerEvent('pointermove', options));
		thumb.dispatchEvent(new PointerEvent('pointerup', options));
	`, []any{deleteThumb}); err != nil {
		t.Fatalf("swipe journal delete control: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByID, "entry-"+firstEntryID, 30*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("swiped journal entry was not deleted: %v", err)
	}
	if err := waitForJournalRecordingCount(driver, 0, 10*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("journal did not remove exactly one swiped entry: %v", err)
	}
	playbackQueryCleared, err := driver.ExecuteScript(`
		return !new URL(location.href).searchParams.has('entry') &&
			!new URL(location.href).searchParams.has('t');
	`, nil)
	if err != nil {
		t.Fatalf("inspect journal URL after deleting selected entry: %v", err)
	}
	if playbackQueryCleared != true {
		t.Fatalf("deleting the selected journal entry left its playback URL active")
	}
	currentRecording := browserhelpers.TestWAV()
	currentRecording[len(currentRecording)-6] = 61
	currentPath := filepath.Join(t.TempDir(), "current-recording.wav")
	if err := os.WriteFile(currentPath, currentRecording, 0600); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(currentPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := driver.Get(journalURL.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.SelectFiles(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", []string{currentPath}, 30*time.Second); err != nil {
		t.Fatal(err)
	}
	// The queue is also absent before the asynchronous file import starts.
	// Wait for this recording on the timeline before reloading the journal.
	recordedAt := info.ModTime().UTC().Format("2006-01-02T15:04:05")
	timelineEntry := fmt.Sprintf("section[aria-label='Journal entries'] a time[datetime^='%s']", recordedAt)
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, timelineEntry, 60*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("imported recording did not appear on the timeline: %v", err)
	}

	if err := driver.Get(journalURL.String()); err != nil {
		t.Fatalf("open journal after submitted recording: %v", err)
	}
	browseJournalView(t, driver, "Days")
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal day']", 30*time.Second); err != nil {
		t.Fatalf("submitted recording days were not selected: %v", err)
	}
	if err := waitForJournalRecordingCount(driver, 1, 30*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("submitted recording did not become a journal entry: %v", err)
	}
	currentDayAudio := append([]byte(nil), audio...)
	currentDayAudio[len(currentDayAudio)-4] = 1
	currentDayFile, err := os.CreateTemp(t.TempDir(), "journal-current-day-*.wav")
	if err != nil {
		t.Fatalf("create second current-day voice memo: %v", err)
	}
	if _, err := currentDayFile.Write(currentDayAudio); err != nil {
		t.Fatalf("write second current-day voice memo: %v", err)
	}
	if err := currentDayFile.Close(); err != nil {
		t.Fatalf("close second current-day voice memo: %v", err)
	}
	currentDayImport, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", 10*time.Second)
	if err != nil {
		t.Fatalf("find current-day journal import input: %v", err)
	}
	if err := currentDayImport.SendKeys(currentDayFile.Name()); err != nil {
		t.Fatalf("import second current-day voice memo: %v", err)
	}
	if err := waitForJournalRecordingCount(driver, 2, 30*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("second current-day voice memo did not become a journal entry: %v", err)
	}
	if err := browserhelpers.WaitForText(driver, "A day that found its own pace", 30*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("in-progress day summary was not displayed after its second entry: %v", err)
	}
	currentDayURL, err := driver.CurrentURL()
	if err != nil {
		t.Fatalf("read current journal day URL: %v", err)
	}
	currentMonthAudio := append([]byte(nil), audio...)
	currentMonthAudio[len(currentMonthAudio)-4] = 2
	currentMonthFile, err := os.CreateTemp(t.TempDir(), "journal-current-month-*.wav")
	if err != nil {
		t.Fatalf("create current-month voice memo: %v", err)
	}
	if _, err := currentMonthFile.Write(currentMonthAudio); err != nil {
		t.Fatalf("write current-month voice memo: %v", err)
	}
	if err := currentMonthFile.Close(); err != nil {
		t.Fatalf("close current-month voice memo: %v", err)
	}
	journalLocation, err := time.LoadLocation("America/Los_Angeles")
	if err != nil {
		t.Fatalf("load journal time zone: %v", err)
	}
	localNow := time.Now().In(journalLocation)
	otherDay := 1
	if localNow.Day() == otherDay {
		otherDay = 2
	}
	otherCurrentMonthTime := time.Date(
		localNow.Year(), localNow.Month(), otherDay, 12, 0, 0, 0, journalLocation,
	)
	if err := os.Chtimes(currentMonthFile.Name(), otherCurrentMonthTime, otherCurrentMonthTime); err != nil {
		t.Fatalf("date voice memo on another day in the current month: %v", err)
	}
	currentMonthImport, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", 10*time.Second)
	if err != nil {
		t.Fatalf("find current-month journal import input: %v", err)
	}
	if err := currentMonthImport.SendKeys(currentMonthFile.Name()); err != nil {
		t.Fatalf("import voice memo on another current-month day: %v", err)
	}
	if _, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", 30*time.Second); err != nil {
		t.Fatalf("current-month journal upload did not finish: %v", err)
	}
	if err := driver.Get(journalURL.String()); err != nil {
		t.Fatalf("return to journal before checking current-month summary: %v", err)
	}
	browseJournalView(t, driver, "Years")
	currentYearRegion, err := browserhelpers.WaitForElement(
		driver,
		selenium.ByXPATH,
		fmt.Sprintf("//*[@aria-label='Journal year'][.//header//time[normalize-space()='%d']]", localNow.Year()),
		30*time.Second,
	)
	if err != nil {
		t.Fatalf("current journal year was not displayed: %v", err)
	}
	currentMonthLink, err := currentYearRegion.FindElement(selenium.ByCSSSelector, "a[data-journal-period-link='month']")
	if err != nil {
		t.Fatalf("current journal year did not list its months: %v", err)
	}
	currentMonthHref, err := currentMonthLink.GetAttribute("href")
	if err != nil || !strings.Contains(currentMonthHref, "/journal/month?") {
		t.Fatalf("read current journal month link: href %q, error %v", currentMonthHref, err)
	}
	currentMonthURL := journalURL
	currentMonthURL.Path = "/journal/month"
	currentMonthQuery := currentMonthURL.Query()
	currentMonthQuery.Set("at", otherCurrentMonthTime.UTC().Format(time.RFC3339))
	currentMonthURL.RawQuery = currentMonthQuery.Encode()
	if err := driver.Get(currentMonthURL.String()); err != nil {
		t.Fatalf("open current journal month: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal month']", 30*time.Second); err != nil {
		t.Fatalf("current journal month did not finish opening: %v", err)
	}
	if err := browserhelpers.WaitForText(driver, "Experiments in attention", 30*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("generated current-month summary was not displayed: %v", err)
	}
	if err := driver.Get(currentDayURL); err != nil {
		t.Fatalf("return to current journal day: %v", err)
	}
	if err := waitForJournalRecordingCount(driver, 2, 30*time.Second); err != nil {
		t.Fatalf("selected day did not retain its two recordings: %v", err)
	}
	currentDayStart := time.Date(
		localNow.Year(), localNow.Month(), localNow.Day(), 0, 0, 0, 0, journalLocation,
	).UTC().Format("2006-01-02T15:04:05Z")
	currentEntries, err := driver.FindElements(
		selenium.ByCSSSelector,
		fmt.Sprintf("[data-journal-period-start='%s'] article[id^='entry-']:has(header button[title$=' recording'])", currentDayStart),
	)
	if err != nil || len(currentEntries) != 2 {
		t.Fatalf("find current-day journal entries: count %d, error %v", len(currentEntries), err)
	}
	entrySummary, err := currentEntries[0].FindElement(selenium.ByCSSSelector, "summary[aria-label='Recording options']")
	if err != nil {
		t.Fatalf("find recording options: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, entrySummary); err != nil {
		t.Fatalf("open recording options: %v", err)
	}
	dateInputs, err := currentEntries[0].FindElements(selenium.ByCSSSelector, "input[type='date']")
	if err != nil {
		t.Fatalf("inspect collapsed journal recording date editor: %v", err)
	}
	if len(dateInputs) != 0 {
		t.Fatalf("journal recording date input was visible before editing")
	}
	editDate, err := currentEntries[0].FindElement(selenium.ByXPATH, ".//button[normalize-space()='Edit recording date' and @aria-expanded='false']")
	if err != nil {
		t.Fatalf("find journal recording date edit control: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, editDate); err != nil {
		t.Fatalf("open journal recording date editor: %v", err)
	}
	dateInput, err := currentEntries[0].FindElement(selenium.ByCSSSelector, "input[type='date']")
	if err != nil {
		t.Fatalf("find journal recording date input: %v", err)
	}
	currentDateValue, err := dateInput.GetAttribute("value")
	if err != nil {
		t.Fatalf("read journal recording date: %v", err)
	}
	currentDate, err := time.Parse(time.DateOnly, currentDateValue)
	if err != nil {
		t.Fatalf("parse journal recording date %q: %v", currentDateValue, err)
	}
	targetDate := currentDate.AddDate(0, 0, 1)
	changedDate, err := driver.ExecuteScript(`
		const input = arguments[0];
		const setValue = Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			'value',
		)?.set;
		if (!setValue) return false;
		setValue.call(input, arguments[1]);
		input.dispatchEvent(new Event('input', { bubbles: true }));
		input.dispatchEvent(new Event('change', { bubbles: true }));
		return input.value === arguments[1];
	`, []any{dateInput, targetDate.Format(time.DateOnly)})
	if err != nil || changedDate != true {
		t.Fatalf("enter corrected journal recording date: changed %v, error %v", changedDate, err)
	}
	saveDate, err := browserhelpers.WaitForEnabledElement(
		driver,
		selenium.ByXPATH,
		"//form[@aria-label='Edit recording date']//button[normalize-space()='Save date' and not(@disabled)]",
		10*time.Second,
	)
	if err != nil {
		t.Fatalf("corrected journal recording date was not editable: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, saveDate); err != nil {
		t.Fatalf("save corrected journal recording date: %v", err)
	}
	if err := waitForJournalPeriodRecordingCount(driver, currentDayStart, 1, 30*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("corrected entry did not leave its original day: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(
		driver,
		selenium.ByXPATH,
		fmt.Sprintf("//*[@data-journal-period-start='%s']//*[normalize-space()='A day that found its own pace']", currentDayStart),
		30*time.Second,
	); err != nil {
		t.Fatalf("original singleton day retained its aggregate summary: %v", err)
	}
	if err := driver.Get(journalURL.String()); err != nil {
		t.Fatalf("return to journal after changing recording date: %v", err)
	}
	browseJournalView(t, driver, "Years")
	targetYear, err := browserhelpers.WaitForElement(
		driver,
		selenium.ByXPATH,
		fmt.Sprintf("//*[@aria-label='Journal year'][.//header//time[normalize-space()='%d']]", targetDate.Year()),
		30*time.Second,
	)
	if err != nil {
		t.Fatalf("corrected journal year was not displayed: %v", err)
	}
	targetMonth, err := targetYear.FindElement(selenium.ByCSSSelector, "a[data-journal-period-link='month']")
	if err != nil {
		t.Fatalf("corrected journal year did not list its months: %v", err)
	}
	targetMonthHref, err := targetMonth.GetAttribute("href")
	if err != nil || !strings.Contains(targetMonthHref, "/journal/month?") {
		t.Fatalf("read corrected journal month link: href %q, error %v", targetMonthHref, err)
	}
	targetMonthURL := journalURL
	targetMonthURL.Path = "/journal/month"
	targetMonthQuery := targetMonthURL.Query()
	targetMonthQuery.Set("at", time.Date(
		targetDate.Year(), targetDate.Month(), targetDate.Day(), 12, 0, 0, 0, journalLocation,
	).UTC().Format(time.RFC3339))
	targetMonthURL.RawQuery = targetMonthQuery.Encode()
	if err := driver.Get(targetMonthURL.String()); err != nil {
		t.Fatalf("open corrected journal month: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal month']", 30*time.Second); err != nil {
		t.Fatalf("corrected journal month did not finish opening: %v", err)
	}
	targetMonthDisclosure, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[aria-label='Journal month']", 30*time.Second)
	if err != nil {
		t.Fatalf("corrected journal month did not open on arrival: %v", err)
	}
	if _, err := targetMonthDisclosure.FindElement(selenium.ByCSSSelector, "a[data-journal-period-link='day']"); err != nil {
		t.Fatal(err)
	}
	openJournalDatePicker(t, driver)
	targetWeek, err := driver.FindElement(selenium.ByCSSSelector, "a[aria-label='Week summary']")
	if err != nil {
		t.Fatalf("corrected journal month did not list its weeks: %v", err)
	}
	targetWeekHref, err := targetWeek.GetAttribute("href")
	if err != nil || !strings.Contains(targetWeekHref, "/journal/week?") {
		t.Fatalf("read corrected journal week link: href %q, error %v", targetWeekHref, err)
	}
	targetWeekURL := journalURL
	targetWeekURL.Path = "/journal/week"
	targetWeekQuery := targetWeekURL.Query()
	targetWeekQuery.Set("at", time.Date(
		targetDate.Year(), targetDate.Month(), targetDate.Day(), 12, 0, 0, 0, journalLocation,
	).UTC().Format(time.RFC3339))
	targetWeekURL.RawQuery = targetWeekQuery.Encode()
	if err := driver.Get(targetWeekURL.String()); err != nil {
		t.Fatalf("open corrected journal week: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal week']", 30*time.Second); err != nil {
		t.Fatalf("corrected journal week did not finish opening: %v", err)
	}
	targetWeekDisclosure, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[aria-label='Journal week']", 30*time.Second)
	if err != nil {
		t.Fatalf("corrected journal week did not open on arrival: %v", err)
	}
	targetDay, err := targetWeekDisclosure.FindElement(selenium.ByCSSSelector, "a[data-journal-period-link='day']")
	if err != nil {
		t.Fatalf("corrected journal week did not list its days: %v", err)
	}
	targetDayHref, err := targetDay.GetAttribute("href")
	if err != nil || !strings.Contains(targetDayHref, "/journal/day?") {
		t.Fatalf("read corrected journal day link: href %q, error %v", targetDayHref, err)
	}
	targetDayURL := journalURL
	targetDayURL.Path = "/journal/day"
	targetDayQuery := targetDayURL.Query()
	targetDayQuery.Set("at", time.Date(
		targetDate.Year(), targetDate.Month(), targetDate.Day(), 12, 0, 0, 0, journalLocation,
	).UTC().Format(time.RFC3339))
	targetDayURL.RawQuery = targetDayQuery.Encode()
	if err := driver.Get(targetDayURL.String()); err != nil {
		t.Fatalf("open corrected journal day: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal day']", 30*time.Second); err != nil {
		t.Fatalf("corrected journal day did not finish opening: %v", err)
	}
	targetDayStart := time.Date(
		targetDate.Year(), targetDate.Month(), targetDate.Day(), 0, 0, 0, 0, journalLocation,
	).UTC().Format("2006-01-02T15:04:05Z")
	correctedEntry, err := browserhelpers.WaitForElement(
		driver,
		selenium.ByCSSSelector,
		fmt.Sprintf("[data-journal-period-start='%s'] article[id^='entry-']:has(header button[title$=' recording'])", targetDayStart),
		30*time.Second,
	)
	if err != nil {
		t.Fatalf("find corrected journal entry: %v", err)
	}
	correctedSummary, err := correctedEntry.FindElement(selenium.ByCSSSelector, "summary[aria-label='Recording options']")
	if err != nil {
		t.Fatalf("find corrected recording options: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, correctedSummary); err != nil {
		t.Fatalf("open corrected recording options: %v", err)
	}
	correctedEditDate, err := correctedEntry.FindElement(selenium.ByXPATH, ".//button[normalize-space()='Edit recording date']")
	if err != nil {
		t.Fatalf("find corrected journal recording date edit control: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, correctedEditDate); err != nil {
		t.Fatalf("open corrected journal recording date editor: %v", err)
	}
	correctedInput, err := correctedEntry.FindElement(selenium.ByCSSSelector, "input[type='date']")
	if err != nil {
		t.Fatalf("find corrected journal entry date: %v", err)
	}
	correctedDate, err := correctedInput.GetAttribute("value")
	if err != nil {
		t.Fatalf("read corrected journal entry date: %v", err)
	}
	if correctedDate != targetDate.Format(time.DateOnly) {
		t.Fatalf("corrected journal entry date = %q, want %q", correctedDate, targetDate.Format(time.DateOnly))
	}
}

func putJournalEntry(ctx context.Context, client *dynamodb.Client, table, entryID string, status apiserver.JournalEntryStatus) error {
	item, err := attributevalue.MarshalMap(apiserver.JournalStoredRecord{
		Id:   "thomas",
		When: "ENTRY#" + entryID,
		Kind: apiserver.JournalStoredRecordKindEntry,
		Entry: &apiserver.JournalStoredEntry{
			SchemaVersion: 1,
			Id:            entryID,
			RecordedAt:    time.Now().UTC(),
			TimeZone:      "America/Los_Angeles",
			ContentType:   "audio/wav",
			AudioKey:      "entries/" + entryID + "/source",
			Status:        status,
			Transcript:    []apiserver.JournalTranscriptSegment{},
		},
	})
	if err != nil {
		return err
	}
	_, err = client.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: &table,
		Item:      item,
	})
	return err
}

func deleteJournalEntry(ctx context.Context, client *dynamodb.Client, table, entryID string) error {
	_, err := client.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: &table,
		Key: map[string]types.AttributeValue{
			"id":   &types.AttributeValueMemberS{Value: "thomas"},
			"when": &types.AttributeValueMemberS{Value: "ENTRY#" + entryID},
		},
	})
	return err
}

func dispatchJournalFile(driver selenium.WebDriver, path, eventType string) error {
	const stagingInputID = "journal-transfer-test-file"
	if _, err := driver.ExecuteScript(`
		const previous = document.getElementById(arguments[0]);
		previous?.remove();
		const input = document.createElement('input');
		input.id = arguments[0];
		input.type = 'file';
		input.hidden = true;
		document.body.append(input);
	`, []any{stagingInputID}); err != nil {
		return fmt.Errorf("create transfer file input: %w", err)
	}
	input, err := driver.FindElement(selenium.ByID, stagingInputID)
	if err != nil {
		return fmt.Errorf("find transfer file input: %w", err)
	}
	if err := input.SendKeys(path); err != nil {
		return fmt.Errorf("load transfer file: %w", err)
	}
	if err := driver.SetAsyncScriptTimeout(30 * time.Second); err != nil {
		return fmt.Errorf("set %s upload timeout: %w", eventType, err)
	}
	value, err := driver.ExecuteScriptAsync(`
		const input = document.getElementById(arguments[0]);
		const eventType = arguments[1];
		const done = arguments[2];
		const uploadInput = document.querySelector(
			'input[type=file]:not(#' + CSS.escape(arguments[0]) + ')'
		);
		if (!input || !uploadInput) {
			done('could not find the staged file or journal upload input');
			return;
		}
		const uploadControl = uploadInput.closest('section[aria-label="Create a journal entry"]');
		const isPending = () => uploadControl?.getAttribute('aria-busy') === 'true';
		let sawPending = isPending();
		let settled = false;
		const finish = error => {
			if (settled) return;
			settled = true;
			observer.disconnect();
			clearTimeout(timer);
			input.remove();
			done(error ?? null);
		};
		const observer = new MutationObserver(() => {
			if (isPending()) sawPending = true;
			else if (sawPending) finish();
		});
		observer.observe(uploadControl, {
			attributes: true,
			attributeFilter: ['aria-busy'],
		});
		const timer = setTimeout(
			() => finish('upload did not settle (pending observed: ' + sawPending + ')'),
			25_000
		);
		const transfer = new DataTransfer();
		if (eventType === 'drop') {
			for (const type of ['dragenter', 'dragover']) {
				const accepted = !document.dispatchEvent(new DragEvent(type, {
					bubbles: true,
					cancelable: true,
					dataTransfer: transfer,
				}));
				if (!accepted) {
					finish(type + ' was not accepted before Chrome materialized the file');
					return;
				}
			}
			for (const file of input.files) transfer.items.add(file);
			document.dispatchEvent(new DragEvent('drop', {
				bubbles: true,
				cancelable: true,
				dataTransfer: transfer,
			}));
		} else {
			for (const file of input.files) transfer.items.add(file);
			const event = new Event('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(event, 'clipboardData', { value: transfer });
			document.dispatchEvent(event);
		}
	`, []any{stagingInputID, eventType})
	if err != nil {
		return fmt.Errorf("dispatch %s event: %w", eventType, err)
	}
	if message, ok := value.(string); ok && message != "" {
		return fmt.Errorf("dispatch %s event: %s", eventType, message)
	}
	return nil
}

func waitForScheduledJournalSummaries(driver selenium.WebDriver, refreshURL string, wantEntries int, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	lastYearSummaryCount := 0
	lastEntryIDCount := 0
	for time.Now().Before(deadline) {
		request, err := http.NewRequest(http.MethodPost, refreshURL, nil)
		if err != nil {
			return err
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			return err
		}
		if err := response.Body.Close(); err != nil {
			return err
		}
		if response.StatusCode != http.StatusNoContent {
			return fmt.Errorf("scheduled journal refresh returned %s", response.Status)
		}
		if err := driver.Refresh(); err != nil {
			return err
		}
		pageDeadline := time.Now().Add(2 * time.Second)
		if pageDeadline.After(deadline) {
			pageDeadline = deadline
		}
		for time.Now().Before(pageDeadline) {
			stateValue, err := driver.ExecuteScript(`
				const yearSummaryCount = [...document.querySelectorAll(
					"[aria-label='Journal year'] header h2"
				)]
					.filter(heading => heading.textContent?.trim() === 'A life with more room in it')
					.length;
				const entryIDCount = new Set(
					[...document.querySelectorAll('[data-citation-entry-id]')]
						.map(citation => citation.getAttribute('data-citation-entry-id'))
						.filter(Boolean)
				).size;
				return { entryIDCount, yearSummaryCount };
			`, nil)
			if err != nil {
				return err
			}
			state, ok := stateValue.(map[string]interface{})
			if !ok {
				return fmt.Errorf("scheduled journal summary state had unexpected type %T", stateValue)
			}
			yearSummaryCount, _ := state["yearSummaryCount"].(float64)
			entryIDCount, _ := state["entryIDCount"].(float64)
			lastYearSummaryCount = int(yearSummaryCount)
			lastEntryIDCount = int(entryIDCount)
			if lastYearSummaryCount > 0 && lastEntryIDCount >= wantEntries {
				return nil
			}
			time.Sleep(100 * time.Millisecond)
		}
	}
	return fmt.Errorf(
		"timed out waiting for a year summary citing %d entries; saw %d year summaries citing %d distinct entries",
		wantEntries,
		lastYearSummaryCount,
		lastEntryIDCount,
	)
}

func waitForJournalSummaryCitations(driver selenium.WebDriver, title string, wantEntries int, timeout time.Duration) error {
	var lastCount any
	err := driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		value, err := webDriver.ExecuteScript(`
			const title = arguments[0];
			const summary = [...document.querySelectorAll('article')].find(article =>
				article.querySelector('h3')?.textContent.trim() === title
			);
			if (!summary) return 0;
			return new Set(
				[...summary.querySelectorAll('[data-citation-entry-id]')]
					.map(citation => citation.getAttribute('data-citation-entry-id'))
					.filter(Boolean)
			).size;
		`, []any{title})
		if err != nil {
			return false, err
		}
		lastCount = value
		count, ok := value.(float64)
		return ok && int(count) >= wantEntries, nil
	}, timeout)
	if err != nil {
		return fmt.Errorf("summary %q cited %v entries, want at least %d: %w", title, lastCount, wantEntries, err)
	}
	return nil
}

func waitForExclusiveJournalAudioPlayback(driver selenium.WebDriver, entryID string, timeout time.Duration) error {
	var lastState any
	err := driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		value, err := webDriver.ExecuteScript(`
			const audios = [...document.querySelectorAll('audio[data-entry-id]')];
			const audio = audios.find(value => value.dataset.entryId === arguments[0]);
			if (!audio) return null;
			const playbackQuery = new URLSearchParams(window.location.search);
			const urlTime = playbackQuery.get('t');
			const spokenLink = document.querySelector('[aria-label="Transcript"]')
				?.querySelector('[data-journal-currently-spoken] a[href]');
			const segmentTime = spokenLink ? new URL(spokenLink.href).searchParams.get('t') : null;
			return {
				currentTime: audio.currentTime,
				ended: audio.ended,
				errorCode: audio.error?.code ?? 0,
				errorMessage: audio.error?.message ?? '',
				otherPlaying: audios.some(value => value !== audio && !value.paused),
				paused: audio.paused,
				readyState: audio.readyState,
				urlEntry: playbackQuery.get('entry') ?? '',
				urlTime: urlTime ?? '',
				// During speech the URL tracks the current segment's start, not
				// every media timeupdate. Pauses and seeks retain an exact cursor.
				segmentTime,
				urlTimeMatches: urlTime !== null && (
					Math.abs(Number(urlTime) - audio.currentTime) <= 0.6 ||
					(!audio.paused && segmentTime !== null && Number(urlTime) === Number(segmentTime))
				),
			};
		`, []any{entryID})
		if err != nil {
			return false, err
		}
		lastState = value
		state, ok := value.(map[string]interface{})
		if !ok {
			return false, nil
		}
		errorCode, _ := state["errorCode"].(float64)
		if errorCode != 0 {
			// Expired presigned URLs fail once before the player refreshes its
			// journal data and resumes with a newly signed source.
			return false, nil
		}
		readyState, _ := state["readyState"].(float64)
		paused, _ := state["paused"].(bool)
		ended, _ := state["ended"].(bool)
		otherPlaying, _ := state["otherPlaying"].(bool)
		currentTime, _ := state["currentTime"].(float64)
		urlEntry, _ := state["urlEntry"].(string)
		urlTime, _ := state["urlTime"].(string)
		urlTimeMatches, _ := state["urlTimeMatches"].(bool)
		return readyState >= 2 && !otherPlaying && urlEntry == entryID && urlTime != "" && urlTimeMatches && !ended && !paused && currentTime > 0.05, nil
	}, timeout)
	if err != nil {
		return fmt.Errorf("%w; entry %s playback state: %#v", err, entryID, lastState)
	}
	return nil
}

func waitForJournalAudioAdvance(driver selenium.WebDriver, entryID string, advance, timeout time.Duration) error {
	if err := driver.SetAsyncScriptTimeout(timeout); err != nil {
		return err
	}
	value, err := driver.ExecuteScriptAsync(`
		const entryID = arguments[0];
		const advance = arguments[1];
		const timeout = arguments[2];
		const done = arguments[3];
		const audio = [...document.querySelectorAll('audio[data-entry-id]')]
			.find(value => value.dataset.entryId === entryID);
		if (!audio) {
			done(null);
			return;
		}
		let urlWrites = 0;
		const originalPushState = history.pushState;
		const originalReplaceState = history.replaceState;
		history.pushState = function(...arguments_) {
			urlWrites += 1;
			return originalPushState.apply(history, arguments_);
		};
		history.replaceState = function(...arguments_) {
			urlWrites += 1;
			return originalReplaceState.apply(history, arguments_);
		};
		const startedAt = audio.currentTime;
		let previous = startedAt;
		let largestRewind = 0;
		const started = performance.now();
		const interval = setInterval(() => {
			const current = audio.currentTime;
			largestRewind = Math.max(largestRewind, previous - current);
			previous = current;
			if (
				current >= startedAt + advance ||
				audio.paused ||
				performance.now() - started >= timeout - 100
			) {
				clearInterval(interval);
				history.pushState = originalPushState;
				history.replaceState = originalReplaceState;
				done({
					currentTime: current,
					largestRewind,
					paused: audio.paused,
					startedAt,
					urlWrites,
				});
			}
		}, 20);
	`, []any{entryID, advance.Seconds(), timeout.Milliseconds()})
	if err != nil {
		return err
	}
	state, ok := value.(map[string]interface{})
	if !ok {
		return fmt.Errorf("journal audio %q was not found", entryID)
	}
	startedAt, _ := state["startedAt"].(float64)
	currentTime, _ := state["currentTime"].(float64)
	largestRewind, _ := state["largestRewind"].(float64)
	paused, _ := state["paused"].(bool)
	urlWrites, _ := state["urlWrites"].(float64)
	want := startedAt + advance.Seconds()
	if paused || currentTime < want {
		return fmt.Errorf("audio advanced from %.3fs to %.3fs; wanted at least %.3fs without pausing", startedAt, currentTime, want)
	}
	if largestRewind > 0.075 {
		return fmt.Errorf("audio rewound by %.3fs while advancing from %.3fs to %.3fs", largestRewind, startedAt, currentTime)
	}
	if urlWrites > 2 {
		return fmt.Errorf("audio playback wrote the URL %.0f times while advancing for %.3fs", urlWrites, currentTime-startedAt)
	}
	return nil
}

func waitForJournalAudioStallRecovery(driver selenium.WebDriver, entryID string, advance, timeout time.Duration) error {
	if err := driver.SetAsyncScriptTimeout(timeout); err != nil {
		return err
	}
	value, err := driver.ExecuteScriptAsync(`
		const entryID = arguments[0];
		const advance = arguments[1];
		const timeout = arguments[2];
		const done = arguments[3];
		const audio = [...document.querySelectorAll('audio[data-entry-id]')]
			.find(value => value.dataset.entryId === entryID);
		if (!audio) {
			done(null);
			return;
		}
		const startedAt = audio.currentTime;
		const startedSource = audio.currentSrc;
		audio.dispatchEvent(new Event('stalled'));
		const started = performance.now();
		const interval = setInterval(() => {
			if (
				(audio.currentSrc !== startedSource &&
					audio.currentTime >= startedAt + advance &&
					!audio.paused) ||
				performance.now() - started >= timeout - 100
			) {
				clearInterval(interval);
				done({
					currentTime: audio.currentTime,
					paused: audio.paused,
					sourceChanged: audio.currentSrc !== startedSource,
					startedAt,
				});
			}
		}, 20);
	`, []any{entryID, advance.Seconds(), timeout.Milliseconds()})
	if err != nil {
		return err
	}
	state, ok := value.(map[string]interface{})
	if !ok {
		return fmt.Errorf("journal audio %q was not found", entryID)
	}
	startedAt, _ := state["startedAt"].(float64)
	currentTime, _ := state["currentTime"].(float64)
	paused, _ := state["paused"].(bool)
	sourceChanged, _ := state["sourceChanged"].(bool)
	if !sourceChanged || paused || currentTime < startedAt+advance.Seconds() {
		return fmt.Errorf(
			"audio source changed %t and advanced from %.3fs to %.3fs (paused %t)",
			sourceChanged,
			startedAt,
			currentTime,
			paused,
		)
	}
	return nil
}

func waitForCurrentlySpokenTranscript(driver selenium.WebDriver, entryID string, timeout time.Duration) error {
	var lastState any
	err := driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		value, err := webDriver.ExecuteScript(`
			const highlighted = [...document.querySelectorAll(
				'[data-journal-currently-spoken]'
			)];
			const audio = [...document.querySelectorAll('audio[data-entry-id]')]
				.find(value => value.dataset.entryId === arguments[0]);
			return {
				matches: highlighted.length === 1 &&
					highlighted[0].closest('[data-journal-transcript]')?.dataset.journalTranscript === arguments[0],
				highlightedEntries: highlighted.map(value => value.closest('[data-journal-transcript]')?.dataset.journalTranscript),
				currentTime: audio?.currentTime,
				paused: audio?.paused,
				ended: audio?.ended,
			};
		`, []any{entryID})
		if err != nil {
			return false, err
		}
		lastState = value
		state, _ := value.(map[string]interface{})
		matches, _ := state["matches"].(bool)
		return matches, nil
	}, timeout)
	if err != nil {
		return fmt.Errorf("%w; entry %s transcript state: %#v", err, entryID, lastState)
	}
	return nil
}

func waitForCenteredJournalTranscript(driver selenium.WebDriver, entryID string, timeout time.Duration) error {
	return driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		value, err := webDriver.ExecuteScript(`
			const transcript = [...document.querySelectorAll('[data-journal-transcript]')]
				.find(value => value.dataset.journalTranscript === arguments[0]);
			const highlighted = transcript?.querySelector('[data-journal-currently-spoken]');
			if (!transcript || !highlighted) {
				return false;
			}
			const transcriptBounds = transcript.getBoundingClientRect();
			const highlightedBounds = highlighted.getBoundingClientRect();
			const distanceFromCenter = Math.abs(
				(highlightedBounds.top + highlightedBounds.height / 2) -
				(transcriptBounds.top + transcriptBounds.height / 2)
			);
			// At either end of the transcript the browser clamps the scroll.
			const visible = highlightedBounds.bottom > transcriptBounds.top && highlightedBounds.top < transcriptBounds.bottom;
			return visible && (distanceFromCenter < transcript.clientHeight * 0.1 ||
				(transcript.scrollTop <= 1 && highlightedBounds.top < transcriptBounds.top + transcriptBounds.height / 2) ||
				(transcript.scrollTop + transcript.clientHeight >= transcript.scrollHeight - 1 && highlightedBounds.bottom > transcriptBounds.top + transcriptBounds.height / 2));
		`, []any{entryID})
		if err != nil {
			return false, err
		}
		centered, _ := value.(bool)
		return centered, nil
	}, timeout)
}

func waitForJournalWaveform(driver selenium.WebDriver, timeout time.Duration) error {
	return driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		value, err := webDriver.ExecuteScript(`
			const canvas = document.querySelector(
				"canvas[aria-label='Live recording waveform']"
			);
			if (!canvas || canvas.width === 0 || canvas.height === 0) return false;
			const pixels = canvas
				.getContext('2d')
				.getImageData(0, 0, canvas.width, canvas.height).data;
			return pixels.some((value, index) => index % 4 === 3 && value > 0);
		`, nil)
		if err != nil {
			return false, err
		}
		drawn, _ := value.(bool)
		return drawn, nil
	}, timeout)
}

func journalRecordingCount(driver selenium.WebDriver) (int, error) {
	elements, err := driver.FindElements(selenium.ByCSSSelector, "article header button[title$=' recording']")
	if err != nil {
		return 0, err
	}
	return len(elements), nil
}

func journalRecordingCountRemains(driver selenium.WebDriver, want int, duration time.Duration) error {
	deadline := time.Now().Add(duration)
	for time.Now().Before(deadline) {
		count, err := journalRecordingCount(driver)
		if err != nil {
			return err
		}
		if count != want {
			return fmt.Errorf("journal audio count = %d, want %d", count, want)
		}
		time.Sleep(100 * time.Millisecond)
	}
	return nil
}

func journalAudioRemainsPaused(driver selenium.WebDriver, entryID string, duration time.Duration) error {
	deadline := time.Now().Add(duration)
	for time.Now().Before(deadline) {
		value, err := driver.ExecuteScript(`
			const audio = [...document.querySelectorAll('audio[data-entry-id]')]
				.find(value => value.dataset.entryId === arguments[0]);
			return audio?.paused ?? null;
		`, []any{entryID})
		if err != nil {
			return err
		}
		paused, ok := value.(bool)
		if !ok || !paused {
			return fmt.Errorf("journal audio %s resumed", entryID)
		}
		time.Sleep(100 * time.Millisecond)
	}
	return nil
}

func waitForJournalRecordingCount(driver selenium.WebDriver, want int, timeout time.Duration) error {
	return driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		count, err := journalRecordingCount(webDriver)
		return count == want, err
	}, timeout)
}

func waitForJournalPeriodRecordingCount(driver selenium.WebDriver, start string, want int, timeout time.Duration) error {
	return driver.WaitWithTimeout(func(webDriver selenium.WebDriver) (bool, error) {
		elements, err := webDriver.FindElements(
			selenium.ByCSSSelector,
			fmt.Sprintf("[data-journal-period-start='%s'] article header button[title$=' recording']", start),
		)
		return len(elements) == want, err
	}, timeout)
}

func TestJournalRecordingControls(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	driver, err := seleniumpkg.NewWithChromeArguments("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream")
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	// An instant is interpreted in the newest entry's zone, which can differ
	// from the recorder's. Select the recorder's civil date explicitly and
	// keep midnight well outside the capture window.
	now := time.Now().UTC()
	if now.Hour() >= 12 {
		location, err := time.LoadLocation("America/Los_Angeles")
		if err != nil {
			t.Fatal(err)
		}
		now = now.In(location)
	}
	if err := driver.SetTimezoneOverride(now.Location().String()); err != nil {
		t.Fatalf("set recording time zone: %v", err)
	}
	root.Path = "/journal/day"
	query := root.Query()
	query.Set("at", now.Format(time.DateOnly))
	root.RawQuery = query.Encode()
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal day']", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	baselineRecordingCount, err := journalRecordingCount(driver)
	if err != nil {
		t.Fatal(err)
	}
	recordButton, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Record a note']", 10*time.Second)
	if err != nil {
		t.Fatalf("record button: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, recordButton); err != nil {
		t.Fatalf("start recording: %v", err)
	}
	if err := waitForJournalWaveform(driver, 10*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("live recording waveform: %v", err)
	}
	submitButton, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Stop and upload']", 10*time.Second)
	if err != nil {
		t.Fatalf("submit recording button: %v", err)
	}
	if label, err := submitButton.Text(); err != nil {
		t.Fatalf("read submit recording button text: %v", err)
	} else if label != "" {
		t.Fatalf("submit recording button had visible text %q", label)
	}
	cancelButton, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Cancel recording']", 10*time.Second)
	if err != nil {
		t.Fatalf("cancel recording button: %v", err)
	}
	if label, err := cancelButton.Text(); err != nil {
		t.Fatalf("read cancel recording button text: %v", err)
	} else if label != "" {
		t.Fatalf("cancel recording button had visible text %q", label)
	}
	const pause = "button[aria-label='Pause recording']"
	const resume = "button[aria-label='Resume recording']"
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, pause, 10*time.Second); err != nil {
		t.Fatalf("pause before cancelling: %v", err)
	}
	if _, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, resume, 10*time.Second); err != nil {
		t.Fatalf("resume control while paused: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, cancelButton); err != nil {
		t.Fatalf("cancel recording: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByCSSSelector, "canvas[aria-label='Live recording waveform']", 10*time.Second); err != nil {
		t.Fatalf("waveform remained after recording stopped: %v", err)
	}
	if err := journalRecordingCountRemains(driver, baselineRecordingCount, 2*time.Second); err != nil {
		t.Fatalf("cancelled recording was submitted: %v", err)
	}

	recordButton, err = browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Record a note']", 10*time.Second)
	if err != nil {
		t.Fatalf("record button after cancellation: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, recordButton); err != nil {
		t.Fatalf("start submitted recording: %v", err)
	}
	if err := waitForJournalWaveform(driver, 10*time.Second); err != nil {
		t.Fatalf("submitted recording waveform: %v", err)
	}
	// Chromium's fake microphone needs a recording timeslice before stopping to
	// emit a non-empty MediaRecorder chunk.
	time.Sleep(1500 * time.Millisecond)
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, pause, 10*time.Second); err != nil {
		t.Fatalf("pause recording: %v", err)
	}
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, resume, 10*time.Second); err != nil {
		t.Fatalf("resume recording: %v", err)
	}
	if err := waitForJournalWaveform(driver, 10*time.Second); err != nil {
		t.Fatalf("resumed recording waveform: %v", err)
	}
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, pause, 10*time.Second); err != nil {
		t.Fatalf("pause before submitting: %v", err)
	}
	submitButton, err = browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Stop and upload']", 10*time.Second)
	if err != nil {
		t.Fatalf("submit recording button: %v", err)
	}
	if err := browserhelpers.ClickElementInView(driver, submitButton); err != nil {
		t.Fatalf("submit recording: %v", err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByCSSSelector, "canvas[aria-label='Live recording waveform']", 10*time.Second); err != nil {
		t.Fatalf("submitted recording did not finish capture: %v", err)
	}
	if _, err := driver.FindElement(selenium.ByXPATH, "//section[@aria-label='Create a journal entry']//p[contains(., 'Uploading your private voice note')]"); err == nil {
		t.Fatal("submitted recording showed the redundant upload caption")
	}
	if _, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Record a note']", 30*time.Second); err != nil {
		t.Fatalf("submitted recording upload did not finish: %v", err)
	}
	if err := waitForJournalRecordingCount(driver, baselineRecordingCount+1, 30*time.Second); err != nil {
		browserhelpers.DumpPageDiagnostics(t, driver)
		t.Fatalf("expected %d recordings on %s after upload: %v", baselineRecordingCount+1, query.Get("at"), err)
	}
}

// Journal upload retries can rerender the recording controls while Selenium
// is using them. Reacquire a stale element, but preserve all other failures.
func withJournalElement(driver selenium.WebDriver, selector string, timeout time.Duration, action func(selenium.WebElement) error) error {
	err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		elements, err := wd.FindElements(selenium.ByCSSSelector, selector)
		if err != nil || len(elements) == 0 {
			return false, err
		}
		err = action(elements[0])
		if browserhelpers.IsStaleElementErr(err) {
			return false, nil
		}
		return err == nil, err
	}, timeout)
	if err != nil {
		return fmt.Errorf("use journal element %s: %w", selector, err)
	}
	return nil
}

func TestJournalRecordingSurvivesFailedUploadAndReload(t *testing.T) {
	testJournalUploadSurvivesFailureAndReload(t, true)
}

func TestJournalImportedUploadSurvivesFailureAndReload(t *testing.T) {
	testJournalUploadSurvivesFailureAndReload(t, false)
}

func testJournalUploadSurvivesFailureAndReload(t *testing.T, recordAudio bool) {
	t.Helper()
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	driver, err := seleniumpkg.NewWithChromeArguments("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream")
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	capture := func(name string) {
		t.Helper()
		if outputDir := os.Getenv("TEST_UNDECLARED_OUTPUTS_DIR"); outputDir != "" {
			if screenshot, err := driver.Screenshot(); err == nil {
				if err := os.WriteFile(filepath.Join(outputDir, name+".png"), screenshot, 0600); err != nil {
					t.Fatal(err)
				}
			} else {
				t.Fatal(err)
			}
		}
	}
	root.Path = "/journal"
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.WaitForNoElement(driver, selenium.ByXPATH, "//*[@role='status' and @aria-label='Loading journal']", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	// Block upload requests while preserving the page and login flow, as when
	// the journal service is unreachable but the browser can load the website.
	if err := driver.ExecuteChromiumCommand("Network.enable", map[string]any{}); err != nil {
		t.Fatal(err)
	}
	if err := driver.ExecuteChromiumCommand("Network.setBlockedURLs", map[string]any{"urls": []string{"*/journal/entries"}}); err != nil {
		t.Fatal(err)
	}
	if recordAudio {
		if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, "button[aria-label='Record a note']", 30*time.Second); err != nil {
			t.Fatal(err)
		}
		if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='timer'][aria-label='Recording duration']", 15*time.Second); err != nil {
			browserhelpers.DumpPageDiagnostics(t, driver)
			t.Fatal(err)
		}
		time.Sleep(2200 * time.Millisecond)
		capture("journal-recording")
		if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, "button[aria-label='Stop and upload']", 10*time.Second); err != nil {
			t.Fatal(err)
		}
	} else {
		path := filepath.Join(t.TempDir(), "imported.wav")
		audio := browserhelpers.TestWAV()
		audio[len(audio)-5] = 37
		if err := os.WriteFile(path, audio, 0600); err != nil {
			t.Fatal(err)
		}
		if err := browserhelpers.SelectFiles(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", []string{path}, 30*time.Second); err != nil {
			t.Fatal(err)
		}
	}
	var message string
	err = withJournalElement(driver, "section[aria-label='Local recordings'] details[open] [role='alert']", 20*time.Second, func(alert selenium.WebElement) error {
		text, err := alert.Text()
		message = text
		return err
	})
	if err != nil || !strings.Contains(message, "Failed to fetch") || !strings.Contains(message, "Will retry automatically.") {
		t.Fatalf("upload error did not explain the failure and recovery: %q, %v", message, err)
	}
	capture("journal-sync-error-desktop")
	if err := withJournalElement(driver, "button[aria-label='Retry sync']", 10*time.Second, func(retry selenium.WebElement) error {
		return retry.SendKeys(selenium.TabKey)
	}); err != nil {
		t.Fatal(err)
	}
	focused, err := driver.ExecuteScript(`return document.activeElement?.getAttribute('aria-label')`, nil)
	if err != nil || focused != "Remove local copy" {
		t.Fatalf("recording controls did not support keyboard navigation: %v, %v", focused, err)
	}
	capture("journal-sync-error-keyboard")
	if err := driver.ResizeWindow("", 390, 844); err != nil {
		t.Fatal(err)
	}
	const downloadSelector = "section[aria-label='Local recordings'] a[download]"
	fingerprint := func() string {
		t.Helper()
		if err := withJournalElement(driver, "section[aria-label='Local recordings'] li > details > summary", 10*time.Second, func(row selenium.WebElement) error {
			details, err := row.FindElement(selenium.ByXPATH, "..")
			if err != nil {
				return err
			}
			open, err := details.GetAttribute("open")
			if err != nil || open != "" {
				return err
			}
			return row.Click()
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "audio[aria-label='Preview local recording']", 10*time.Second); err != nil {
			t.Fatal(err)
		}
		quietQueue, err := driver.ExecuteScript(`
			const queue = document.querySelector("section[aria-label='Local recordings']");
			const controls = [...queue.querySelectorAll('a[download], button[aria-label], summary[aria-label]')];
			return !queue.innerText.includes('Waiting to sync') &&
				!queue.innerText.includes('Audio stays') &&
				controls.every(control => control.innerText.trim() === '' &&
					control.getBoundingClientRect().width >= 44 &&
					control.getBoundingClientRect().height >= 44);
		`, nil)
		if err != nil || quietQueue != true {
			t.Fatalf("recording queue was not compact and accessible: %v, %v", quietQueue, err)
		}
		directory := t.TempDir()
		if err := driver.ExecuteChromiumCommand("Page.setDownloadBehavior", map[string]any{"behavior": "allow", "downloadPath": directory}); err != nil {
			t.Fatal(err)
		}
		if err := withJournalElement(driver, downloadSelector+"[href^='blob:']", 10*time.Second, func(link selenium.WebElement) error {
			return browserhelpers.ClickElementInView(driver, link)
		}); err != nil {
			t.Fatal(err)
		}
		var audio []byte
		if err := driver.WaitWithTimeout(func(selenium.WebDriver) (bool, error) {
			files, err := os.ReadDir(directory)
			if err != nil {
				return false, err
			}
			for _, file := range files {
				if strings.HasSuffix(file.Name(), ".webm") || strings.HasSuffix(file.Name(), ".wav") {
					audio, err = os.ReadFile(filepath.Join(directory, file.Name()))
					return len(audio) > 0, err
				}
			}
			return false, nil
		}, 10*time.Second); err != nil {
			t.Fatalf("audio download failed: %v", err)
		}
		return fmt.Sprintf("%d:%x", len(audio), sha256.Sum256(audio))
	}
	before := fingerprint()
	capture("journal-sync-mobile")
	readableMetadata, err := driver.ExecuteScript(`
		return [...document.querySelectorAll("section[aria-label='Local recordings'] small")]
			.every(e => e.textContent.trim() && !getComputedStyle(e).color.endsWith(' / 0)'));
	`, nil)
	if err != nil || readableMetadata != true {
		t.Fatalf("recording metadata was not visible: %v, %v", readableMetadata, err)
	}
	fitsViewport, err := driver.ExecuteScript(`return document.documentElement.scrollWidth <= window.innerWidth`, nil)
	if err != nil || fitsViewport != true {
		t.Fatalf("mobile journal overflows viewport: %v, %v", fitsViewport, err)
	}
	if err := driver.Refresh(); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "section[aria-label='Local recordings'] details[open] [role='alert']", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	if after := fingerprint(); after != before {
		t.Fatal("recording audio changed after reload")
	}
	if err := driver.ExecuteChromiumCommand("Network.setBlockedURLs", map[string]any{"urls": []string{}}); err != nil {
		t.Fatal(err)
	}
	// The periodic retry must sync without another user action.
	if err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		links, err := wd.FindElements(selenium.ByCSSSelector, downloadSelector)
		return err == nil && len(links) == 0, nil
	}, 90*time.Second); err != nil {
		t.Fatalf("local audio did not sync and receive server confirmation: %v", err)
	}
}

func TestJournalRecordingLocationMaps(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	driver, err := seleniumpkg.NewWithChromeArguments("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream")
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	if err := driver.SetTimezoneOverride("UTC"); err != nil {
		t.Fatalf("set recording time zone: %v", err)
	}
	if err := driver.ExecuteChromiumCommand("Browser.grantPermissions", map[string]any{"origin": root.String(), "permissions": []string{"geolocation"}}); err != nil {
		t.Fatal(err)
	}
	if err := driver.ExecuteChromiumCommand("Emulation.setGeolocationOverride", map[string]any{"latitude": 40.7, "longitude": -74, "accuracy": 25}); err != nil {
		t.Fatal(err)
	}
	root.Path = "/journal"
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, "button[aria-label='Record a note']", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	const captureDuration = 1500 * time.Millisecond
	// Readiness and clicking share one budget, excluding the recording timeslice.
	deadline := time.Now().Add(10*time.Second + captureDuration)
	if _, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Stop and upload']", 10*time.Second); err != nil {
		t.Fatal(err)
	}
	// Capture at least one real MediaRecorder timeslice from the fake microphone.
	time.Sleep(captureDuration)
	// Recording progress can replace the control while a timeslice is captured.
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, "button[aria-label='Stop and upload']", time.Until(deadline)); err != nil {
		t.Fatal(err)
	}
	const pinSelector = "[role='region'][aria-label^='Recording locations:'] a[aria-label*='40.7000, -74.0000']"
	for _, route := range []string{"/journal", "/journal/month", "/journal/year"} {
		root.Path = route
		if err := driver.Get(root.String()); err != nil {
			t.Fatal(err)
		}
		// Hydration can replace a pin between finding it and reading its href.
		// Take both steps in one browser task so no element handle goes stale.
		var href string
		err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
			value, err := wd.ExecuteScript(`return document.querySelector(arguments[0])?.href ?? null`, []any{pinSelector})
			if err != nil {
				return false, err
			}
			href, _ = value.(string)
			return href != "", nil
		}, 60*time.Second)
		if err != nil {
			browserhelpers.DumpPageDiagnostics(t, driver)
			t.Fatalf("recording pin missing on %s: %v", route, err)
		}
		if route == "/journal" {
			// Another test dates a note tomorrow, which can put the default
			// month and year beyond this recording. Follow the pin's own date.
			link, err := url.Parse(href)
			if err != nil || link.Query().Get("at") == "" {
				t.Fatalf("missing recording date in map pin %q: %v", href, err)
			}
			query := root.Query()
			// Month and year interpret instants in the newest note's zone,
			// but group recordings by their own civil dates. Noon on the UTC
			// recording date stays on that date in both UTC and Los Angeles.
			recorded, err := time.Parse(time.RFC3339Nano, link.Query().Get("at"))
			if err != nil {
				t.Fatal(err)
			}
			query.Set("at", recorded.UTC().Format(time.DateOnly)+"T12:00:00Z")
			root.RawQuery = query.Encode()
			if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "section[aria-label='Journal entries']", 30*time.Second); err != nil {
				t.Fatalf("journal overview must show its entries alongside the location map: %v", err)
			}
		}
		thin, err := driver.ExecuteScript(`return Array.from(document.querySelectorAll('[role="region"][aria-label^="Recording locations:"]')).every(map => map.getBoundingClientRect().height === 144)`, nil)
		if err != nil || thin != true {
			t.Fatalf("map height on %s: %v, %v", route, thin, err)
		}
		for _, width := range []int{1280, 390} {
			if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{
				"width": width, "height": 844, "deviceScaleFactor": 1, "mobile": false,
			}); err != nil {
				t.Fatal(err)
			}
			if _, err := driver.ExecuteScript(`document.querySelector('[role="region"][aria-label^="Recording locations:"]').scrollIntoView({block: 'center', behavior: 'instant'})`, nil); err != nil {
				t.Fatal(err)
			}
			if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "aside[aria-label='Copyright notices'] a[href='https://www.openstreetmap.org/copyright']", 10*time.Second); err != nil {
				t.Fatalf("visible map has no copyright notice: %v", err)
			}
			var layout any
			err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
				// ResizeObserver positions the pins after the browser changes the viewport.
				var err error
				layout, err = wd.ExecuteScript(`
					const pins = [...document.querySelectorAll('[role="region"][aria-label^="Recording locations:"] :is(a, summary)[aria-label]')];
					if (window.innerWidth !== arguments[0] || !pins.length) return null;
					const undersized = pins.map(pin => {
						const {width, height} = pin.getBoundingClientRect();
						return [width, height];
					}).filter(([w, h]) => w < 44 || h < 44);
					const pageWidth = document.documentElement.scrollWidth;
					if (pageWidth <= window.innerWidth && !undersized.length) return true;
					return {pageWidth, undersized};
				`, []any{width})
				return layout != nil, err
			}, 10*time.Second)
			if err != nil {
				t.Fatalf("wait for map targets on %s at %dpx: %v", route, width, err)
			}
			if layout != true {
				t.Fatalf("map target size or page overflow on %s at %dpx: %v", route, width, layout)
			}
			if outputDir := os.Getenv("TEST_UNDECLARED_OUTPUTS_DIR"); outputDir != "" && route == "/journal/year" {
				if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "svg[aria-label='Location map'][aria-busy='false']", 30*time.Second); err != nil {
					t.Fatal("map did not finish loading its vector tiles", err)
				}

				for _, scheme := range []string{"light", "dark"} {
					if err := driver.ExecuteChromiumCommand("Emulation.setEmulatedMedia", map[string]any{
						"features": []map[string]string{{"name": "prefers-color-scheme", "value": scheme}},
					}); err != nil {
						t.Fatal(err)
					}
					// Allow the new media query to paint before capturing its palette.
					painted, err := driver.ExecuteScriptAsync(`
						const [scheme, done] = arguments;
						requestAnimationFrame(() => requestAnimationFrame(() =>
							done(matchMedia('(prefers-color-scheme: ' + scheme + ')').matches)));
					`, []any{scheme})
					if err != nil || painted != true {
						t.Fatalf("map did not switch to %s: %v %v", scheme, painted, err)
					}
					screenshot, err := driver.Screenshot()
					if err != nil {
						t.Fatal(err)
					}
					if err := os.WriteFile(filepath.Join(outputDir, fmt.Sprintf("journal-location-map-%s-%d.png", scheme, width)), screenshot, 0600); err != nil {
						t.Fatal(err)
					}
				}
			}
		}
	}
	pin, err := driver.FindElement(selenium.ByCSSSelector, pinSelector)
	if err != nil {
		t.Fatal(err)
	}
	destination, err := pin.GetAttribute("href")
	if err != nil {
		t.Fatal(err)
	}
	mapLink, err := url.Parse(destination)
	if err != nil || mapLink.Fragment == "" {
		t.Fatalf("map pin needs a recording anchor: %s %v", destination, err)
	}
	if err := pin.SendKeys(selenium.EnterKey); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByID, mapLink.Fragment, 30*time.Second); err != nil {
		t.Fatalf("map pin did not open its note: %v", err)
	}
	entry, err := driver.FindElement(selenium.ByID, mapLink.Fragment)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.FindElement(selenium.ByCSSSelector, ":scope > header + [role='region'][aria-label^='Recording locations:']"); err != nil {
		t.Fatalf("recording map must immediately follow its title and controls: %v", err)
	}
	browserhelpers.SaveNavigationScreenshot(t, driver, "journal-entry-map.png")
	// The day may contain just this one entry. Use a short viewport so
	// scrolling to the site's header puts the entire map out of view.
	if err := driver.ExecuteChromiumCommand("Emulation.setDeviceMetricsOverride", map[string]any{
		"width": 390, "height": 220, "deviceScaleFactor": 1, "mobile": false,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := driver.ExecuteScript("window.scrollTo({top: 0, behavior: 'instant'})", nil); err != nil {
		t.Fatal(err)
	}
	if err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		value, err := wd.ExecuteScript(`return [...document.querySelectorAll('[role="region"][aria-label^="Recording locations:"]')].every(map => map.getBoundingClientRect().top >= innerHeight || map.getBoundingClientRect().bottom <= 0) && !document.querySelector('aside[aria-label="Copyright notices"]')`, nil)
		return value == true, err
	}, 10*time.Second); err != nil {
		t.Fatalf("copyright remained after scrolling away from maps: %v", err)
	}
}

func TestJournalLocationPermissionError(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	driver, err := seleniumpkg.NewWithChromeArguments("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream")
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	if err := driver.ExecuteChromiumCommand("Browser.setPermission", map[string]any{
		"origin": root.String(), "permission": map[string]any{"name": "geolocation"}, "setting": "denied",
	}); err != nil {
		t.Fatal(err)
	}
	root.Path = "/journal"
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, "button[aria-label='Record a note']", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	const noticeSelector = "section[aria-label='Create a journal entry'] [role='status']"
	if err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		notice, err := wd.FindElement(selenium.ByCSSSelector, noticeSelector)
		if err != nil {
			return false, nil
		}
		text, err := notice.Text()
		return err == nil && strings.Contains(text, "Location access is blocked.") && strings.Contains(text, "browser and device settings"), nil
	}, 10*time.Second); err != nil {
		t.Fatalf("location permission failure was not shown: %v", err)
	}
	// Keep recording past the ordinary error timeout; the location notice must persist.
	if err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		timer, err := wd.FindElement(selenium.ByCSSSelector, "[role='timer'][aria-label='Recording duration']")
		if err != nil {
			return false, nil
		}
		text, err := timer.Text()
		return err == nil && text >= "00:00:09", nil
	}, 15*time.Second); err != nil {
		t.Fatalf("recording did not continue after location denial: %v", err)
	}
	for _, width := range []int{1280, 390} {
		if err := driver.ResizeWindow("", width, 844); err != nil {
			t.Fatal(err)
		}
		if _, err := driver.ExecuteScript(`document.querySelector("section[aria-label='Create a journal entry']").scrollIntoView({block: 'center', behavior: 'instant'})`, nil); err != nil {
			t.Fatal(err)
		}
		fits, err := driver.ExecuteScript(`
			const notice = document.querySelector("section[aria-label='Create a journal entry'] [role='status']");
			return document.documentElement.scrollWidth <= window.innerWidth &&
				notice?.innerText.includes('Location access is blocked.') && notice.getBoundingClientRect().height > 0;
		`, nil)
		if err != nil || fits != true {
			t.Fatalf("location notice overflowed at %dpx: %v, %v", width, fits, err)
		}
		if outputDir := os.Getenv("TEST_UNDECLARED_OUTPUTS_DIR"); outputDir != "" {
			if screenshot, err := driver.Screenshot(); err == nil {
				_ = os.WriteFile(filepath.Join(outputDir, fmt.Sprintf("journal-location-error-%d.png", width)), screenshot, 0600)
			}
		}
	}
	if err := browserhelpers.ClickElementWithRetry(driver, selenium.ByCSSSelector, "button[aria-label='Stop and upload']", 10*time.Second); err != nil {
		t.Fatal(err)
	}
	if _, err := browserhelpers.WaitForEnabledElement(driver, selenium.ByCSSSelector, "button[aria-label='Record a note']", 10*time.Second); err != nil {
		t.Fatalf("could not finish recording after location denial: %v", err)
	}
}

func TestJournalDuplicateUploadClearsLocalCopy(t *testing.T) {
	deployment, err := itestconfig.Load(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	bucket := deployment.Environment["JOURNAL_BUCKET_NAME"]
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	driver, err := seleniumpkg.NewWithChromeCapabilities(selenium.Capabilities{"goog:loggingPrefs": map[string]string{"performance": "ALL"}})
	if err != nil {
		t.Fatal(err)
	}
	defer driver.Close()
	root.Path = "/journal"
	if err := driver.Get(root.String()); err != nil {
		t.Fatal(err)
	}
	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
		t.Fatal(err)
	}
	audio := browserhelpers.TestWAV()
	audio[len(audio)-4] = 73
	path := filepath.Join(t.TempDir(), "duplicate.wav")
	if err := os.WriteFile(path, audio, 0600); err != nil {
		t.Fatal(err)
	}
	for attempt := range 2 {
		// A completed duplicate can clear immediately. Observe the accepted PUT
		// rather than requiring that its transient queue row survives polling.
		if _, err := driver.Log(log.Performance); err != nil {
			t.Fatal(err)
		}
		if err := browserhelpers.SelectFiles(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", []string{path}, 30*time.Second); err != nil {
			t.Fatal(err)
		}
		requests := map[string]string{}
		var acceptedKey string
		if err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
			entries, err := wd.Log(log.Performance)
			if err != nil {
				return false, err
			}
			for _, entry := range entries {
				var event struct {
					Message struct {
						Method string `json:"method"`
						Params struct {
							RequestID string                       `json:"requestId"`
							Request   struct{ Method, URL string } `json:"request"`
							Response  struct{ Status int }         `json:"response"`
						} `json:"params"`
					} `json:"message"`
				}
				if err := json.Unmarshal([]byte(entry.Message), &event); err != nil {
					return false, err
				}
				message := event.Message
				if message.Method == "Network.requestWillBeSent" && message.Params.Request.Method == "PUT" {
					u, err := url.Parse(message.Params.Request.URL)
					if err == nil && strings.HasPrefix(u.Path, "/"+bucket+"/entries/") && u.Query().Get("X-Amz-Signature") != "" {
						requests[message.Params.RequestID] = strings.TrimPrefix(u.Path, "/"+bucket+"/")
					}
				}
				if message.Method == "Network.responseReceived" && requests[message.Params.RequestID] != "" {
					acceptedKey = requests[message.Params.RequestID]
					if message.Params.Response.Status < 200 || message.Params.Response.Status >= 300 {
						return false, fmt.Errorf("upload returned HTTP %d", message.Params.Response.Status)
					}
					return true, nil
				}
			}
			return false, nil
		}, 10*time.Second); err != nil {
			t.Fatalf("upload %d was not accepted: %v", attempt, err)
		}
		if attempt == 0 {
			objects := s3.NewFromConfig(deployment.AWS, func(o *s3.Options) { o.UsePathStyle = true })
			object, err := objects.GetObject(t.Context(), &s3.GetObjectInput{Bucket: &bucket, Key: &acceptedKey})
			if err != nil {
				t.Fatalf("read browser upload from S3: %v", err)
			}
			stored, err := io.ReadAll(object.Body)
			object.Body.Close()
			if err != nil || !bytes.Equal(stored, audio) {
				t.Fatalf("S3 returned %d bytes, expected original recording: %v", len(stored), err)
			}
		}
		if err := browserhelpers.WaitForNoElement(driver, selenium.ByCSSSelector, "section[aria-label='Local recordings']", 60*time.Second); err != nil {
			browserhelpers.DumpPageDiagnostics(t, driver)
			t.Fatalf("upload %d stayed in the local queue: %v", attempt, err)
		}
	}
}

func TestJournalNavigationReturnsToTop(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatal(err)
	}
	root.Path = "/journal"
	for sizeIndex, width := range []int{1280, 390} {
		t.Run(fmt.Sprintf("width-%d", width), func(t *testing.T) {
			logJournalRunnerResources(t)
			driver, err := seleniumpkg.NewWithChromeCapabilities(selenium.Capabilities{"goog:loggingPrefs": map[string]string{"performance": "ALL"}})
			if err != nil {
				t.Fatal(err)
			}
			defer driver.Close()
			defer func() {
				if t.Failed() {
					logJournalNetworkRequests(t, driver)
				}
			}()
			if err := driver.ResizeWindow("", width, 844); err != nil {
				t.Fatal(err)
			}
			// Give each viewport its own year so only its imports can populate the month list.
			focus := time.Date(2001+sizeIndex, time.July, 16, 12, 0, 0, 0, time.UTC)
			yearURL := root
			yearURL.Path = "/journal/year"
			yearURL.RawQuery = url.Values{"at": {focus.Format(time.RFC3339)}}.Encode()
			if err := driver.Get(yearURL.String()); err != nil {
				t.Fatal(err)
			}
			if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
				t.Fatal(err)
			}
			if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "[role='region'][aria-label='Journal year']", 30*time.Second); err != nil {
				t.Fatal(err)
			}
			var paths []string
			for i := range 6 {
				audio := browserhelpers.TestWAV()
				audio[len(audio)-4] = byte(90 + sizeIndex*6 + i)
				path := filepath.Join(t.TempDir(), fmt.Sprintf("scroll-%d.wav", i))
				if err := os.WriteFile(path, audio, 0600); err != nil {
					t.Fatal(err)
				}
				at := focus.AddDate(0, -i, 0)
				if err := os.Chtimes(path, at, at); err != nil {
					t.Fatal(err)
				}
				paths = append(paths, path)
			}
			if err := browserhelpers.SelectFiles(driver, selenium.ByCSSSelector, "input[aria-label='Import voice memo']", paths, 30*time.Second); err != nil {
				t.Fatal(err)
			}
			if err := driver.WaitWithTimeout(func(d selenium.WebDriver) (bool, error) {
				months, err := d.FindElements(selenium.ByCSSSelector, "ol[aria-label='Browse months'] li a")
				return len(months) == len(paths), err
			}, 60*time.Second); err != nil {
				browserhelpers.DumpPageDiagnostics(t, driver)
				t.Fatalf("imported recordings did not appear in all %d months: %v", len(paths), err)
			}
			if err := browserhelpers.WaitForNoElement(driver, selenium.ByCSSSelector, "section[aria-label='Local recordings']", 60*time.Second); err != nil {
				if queue, findErr := driver.FindElement(selenium.ByCSSSelector, "section[aria-label='Local recordings']"); findErr == nil {
					text, textErr := queue.Text()
					t.Logf("remaining local recordings: %s (error=%v)", text, textErr)
				}
				browserhelpers.DumpPageDiagnostics(t, driver)
				t.Fatal(err)
			}
			overview := yearURL
			overview.Path = "/journal"
			if err := driver.Get(overview.String()); err != nil {
				t.Fatal(err)
			}
			if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "section[aria-label='Journal entries']", 30*time.Second); err != nil {
				t.Fatal(err)
			}
			for _, destination := range []struct{ label, path string }{
				{"Years", "/journal/year"}, {"Months", "/journal/month"},
				{"Weeks", "/journal/week"}, {"Days", "/journal/day"},
				{"Overview", "/journal"}, {"Wiki", "/journal"},
			} {
				if _, err := driver.ExecuteScript(`window.scrollTo(0, 400); return window.scrollY;`, nil); err != nil {
					t.Fatal(err)
				}
				if err := driver.WaitWithTimeout(func(d selenium.WebDriver) (bool, error) {
					scrolled, err := d.ExecuteScript(`return window.scrollY > 0;`, nil)
					return scrolled == true, err
				}, 5*time.Second); err != nil {
					t.Fatalf("%s source page was not scrollable: %v", destination.label, err)
				}
				browseJournalView(t, driver, destination.label)
				browserhelpers.AssertJournalNavigationAtTop(t, driver, destination.path)
			}
			browserhelpers.SaveNavigationScreenshot(t, driver, fmt.Sprintf("journal-navigation-top-%d.png", width))
		})
	}
}

// Keep allocation, pressure and request timing beside browser failures so slow
// service responses can be distinguished from a renderer or confirmation fault.
func logJournalRunnerResources(t *testing.T) {
	t.Helper()
	started := time.Now()
	before := map[string]string{}
	for _, name := range []string{"cpu.max", "memory.max", "cpu.stat", "cpu.pressure", "io.pressure", "memory.events"} {
		if value, err := os.ReadFile("/sys/fs/cgroup/" + name); err == nil {
			before[name] = strings.TrimSpace(string(value))
		}
	}
	t.Cleanup(func() {
		for _, name := range []string{"cpu.max", "memory.max", "cpu.stat", "cpu.pressure", "io.pressure", "memory.events"} {
			if value, err := os.ReadFile("/sys/fs/cgroup/" + name); err == nil {
				t.Logf("runner %s: before=%q after=%q", name, before[name], strings.TrimSpace(string(value)))
			}
		}
		t.Logf("runner observed wall time: %s", time.Since(started))
	})
}

func logJournalNetworkRequests(t *testing.T, driver selenium.WebDriver) {
	t.Helper()
	logs, err := driver.Log(log.Performance)
	if err != nil {
		t.Logf("network diagnostics: %v", err)
		return
	}
	type observedRequest struct {
		path, method, failure string
		start, end, wall      float64
		status                int
	}
	requests := map[string]*observedRequest{}
	var latest float64
	for _, entry := range logs {
		var event struct {
			Message struct {
				Method string `json:"method"`
				Params struct {
					ID        string                       `json:"requestId"`
					Timestamp float64                      `json:"timestamp"`
					WallTime  float64                      `json:"wallTime"`
					Error     string                       `json:"errorText"`
					Request   struct{ URL, Method string } `json:"request"`
					Response  struct{ Status int }         `json:"response"`
				} `json:"params"`
			} `json:"message"`
		}
		if json.Unmarshal([]byte(entry.Message), &event) != nil {
			continue
		}
		p := event.Message.Params
		if p.Timestamp > latest {
			latest = p.Timestamp
		}
		if event.Message.Method == "Network.requestWillBeSent" {
			u, err := url.Parse(p.Request.URL)
			if err != nil || !(strings.HasPrefix(u.Path, "/journal") || u.Query().Has("X-Amz-Signature")) {
				continue
			}
			// Log only the path: signed URL parameters and headers are private.
			requests[p.ID] = &observedRequest{path: u.Path, method: p.Request.Method, start: p.Timestamp, wall: p.WallTime}
		}
		if request := requests[p.ID]; request != nil {
			switch event.Message.Method {
			case "Network.responseReceived":
				request.status = p.Response.Status
			case "Network.loadingFinished", "Network.loadingFailed":
				request.end = p.Timestamp
				request.failure = p.Error
			}
		}
	}
	ordered := make([]*observedRequest, 0, len(requests))
	for _, request := range requests {
		ordered = append(ordered, request)
	}
	elapsed := func(request *observedRequest) float64 {
		if request.end > 0 {
			return request.end - request.start
		}
		if request.wall > 0 {
			return float64(time.Now().UnixNano())/1e9 - request.wall
		}
		return latest - request.start
	}
	sort.Slice(ordered, func(i, j int) bool { return elapsed(ordered[i]) > elapsed(ordered[j]) })
	for index, request := range ordered {
		if index == 12 {
			break
		}
		t.Logf("journal request %s %s: elapsed=%.3fs status=%d completed=%v failure=%q", request.method, request.path, elapsed(request), request.status, request.end > 0, request.failure)
	}
}
