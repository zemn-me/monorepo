package selenium_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/tebeka/selenium"

	seleniumpkg "github.com/zemn-me/monorepo/go/seleniumutil"
	"github.com/zemn-me/monorepo/project/me/zemn/testing/browserhelpers"
	"github.com/zemn-me/monorepo/project/me/zemn/testing/oidc"
)

func TestAdminSettingsEndToEnd(t *testing.T) {
	root, err := browserhelpers.FrontendRoot()
	if err != nil {
		t.Fatalf("could not find frontend root: %v", err)
	}
	driver, err := seleniumpkg.New()
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	defer driver.Close()

	adminURL := root
	adminURL.Path = "/admin"

	if err := driver.Get(adminURL.String()); err != nil {
		t.Fatalf("navigate admin: %v", err)
	}

	if hostVal, err := driver.ExecuteScript("return window.location.hostname;", nil); err == nil {
		t.Logf("admin hostname: %v", hostVal)
	}
	if _, err := browserhelpers.WaitForLoginButtonReady(driver, 20*time.Second); err != nil {
		t.Fatalf("oidc login readiness: %v", err)
	}

	if err := browserhelpers.PerformOIDCLogin(driver, "Login as local subject", 30*time.Second); err != nil {
		t.Fatalf("oidc login: %v", err)
	}

	syncIndicatorSelector := "output[aria-label='Callbox settings status']"
	syncIndicatorSyncedSelector := syncIndicatorSelector + "[aria-busy='false']"
	syncIndicatorBusySelector := syncIndicatorSelector + "[aria-busy='true']"
	uidValueSelector := "output[aria-label='Admin UID value']"
	if err := browserhelpers.WaitForText(driver, "You are logged in.", 30*time.Second); err != nil {
		body, _ := driver.ExecuteScript("return document.body ? document.body.innerHTML : ''", nil)
		t.Fatalf("wait for login text: %v (body snippet: %v)", err, body)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, uidValueSelector, 30*time.Second); err != nil {
		body, _ := driver.ExecuteScript("return document.body ? document.body.innerHTML : ''", nil)
		t.Fatalf("wait for admin uid output: %v (body snippet: %v)", err, body)
	}
	if err := expectElementText(driver, syncIndicatorSyncedSelector, "Sync status: synced", 30*time.Second); err != nil {
		t.Fatalf("initial settings sync: %v", err)
	}
	if err := expectElementText(driver, uidValueSelector, oidc.LocalSubject, 10*time.Second); err != nil {
		t.Fatalf("admin uid mismatch: %v", err)
	}

	authorizerNumber := fmt.Sprintf("+1202556%04d", time.Now().UnixNano()%10000)
	entryCodeValue := fmt.Sprintf("%05d", time.Now().UnixNano()%100000)
	fallbackValue := fmt.Sprintf("+1202555%04d", (time.Now().UnixNano()/2)%10000)

	authorizerAddButton, err := browserhelpers.WaitForElement(driver, selenium.ByXPATH, "//fieldset[legend[normalize-space()='Authorizers']]//button[normalize-space()='+']", 10*time.Second)
	if err != nil {
		t.Fatalf("authorizer add button: %v", err)
	}
	if err := authorizerAddButton.Click(); err != nil {
		t.Fatalf("click authorizer add button: %v", err)
	}

	authorizerInput, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[name='authorizers.0.phoneNumber']", 10*time.Second)
	if err != nil {
		t.Fatalf("authorizer phone input: %v", err)
	}
	if err := replaceSetting(driver, authorizerInput, authorizerNumber); err != nil {
		t.Fatalf("fill authorizer phone: %v", err)
	}

	entryCodeAddButton, err := browserhelpers.WaitForElement(driver, selenium.ByXPATH, "//fieldset[legend[normalize-space()='Entry Codes']]//button[normalize-space()='+']", 10*time.Second)
	if err != nil {
		t.Fatalf("entry code add button: %v", err)
	}
	if err := entryCodeAddButton.Click(); err != nil {
		t.Fatalf("click entry code add button: %v", err)
	}

	entryCodeInput, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[name='entryCodes.0.code']", 10*time.Second)
	if err != nil {
		t.Fatalf("entry code input: %v", err)
	}
	if err := replaceSetting(driver, entryCodeInput, entryCodeValue); err != nil {
		t.Fatalf("fill entry code: %v", err)
	}

	fallbackInput, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[id$='fallbackPhone']", 10*time.Second)
	if err != nil {
		t.Fatalf("fallback phone input: %v", err)
	}
	if err := replaceSetting(driver, fallbackInput, fallbackValue); err != nil {
		t.Fatalf("fill fallback phone: %v", err)
	}

	partyCheckbox, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[type='checkbox'][id$='partyMode']", 10*time.Second)
	if err != nil {
		t.Fatalf("party mode checkbox: %v", err)
	}
	isSelected, err := partyCheckbox.IsSelected()
	if err != nil {
		t.Fatalf("read initial party mode state: %v", err)
	}
	if isSelected {
		if err := partyCheckbox.Click(); err != nil {
			t.Fatalf("ensure party mode unchecked: %v", err)
		}
	}

	submit, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "form input[type='submit']", 10*time.Second)
	if err != nil {
		t.Fatalf("submit button: %v", err)
	}
	// Keep the real save in flight so a fast response cannot clear the busy
	// indicator between the WebDriver click and the assertion.
	if err := driver.ExecuteChromiumCommand("Fetch.enable", map[string]any{
		"patterns": []map[string]string{{
			"urlPattern": "*/callbox/settings", "resourceType": "Fetch", "requestStage": "Response",
		}},
	}); err != nil {
		t.Fatalf("pause callbox settings response: %v", err)
	}
	if err := submit.Click(); err != nil {
		t.Fatalf("submit admin form: %v", err)
	}
	if _, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, syncIndicatorBusySelector, 5*time.Second); err != nil {
		t.Fatalf("settings sync indicator did not enter pending state: %v", err)
	}
	if err := driver.ExecuteChromiumCommand("Fetch.disable", map[string]any{}); err != nil {
		t.Fatalf("release callbox settings response: %v", err)
	}
	if err := expectElementText(driver, syncIndicatorSyncedSelector, "Sync status: synced", 30*time.Second); err != nil {
		t.Fatalf("settings sync indicator did not return to synced: %v", err)
	}

	if err := driver.Get(adminURL.String()); err != nil {
		t.Fatalf("reload admin after save: %v", err)
	}

	if err := browserhelpers.WaitForText(driver, "You are logged in.", 30*time.Second); err != nil {
		body, _ := driver.ExecuteScript("return document.body ? document.body.innerHTML : ''", nil)
		t.Fatalf("wait for login text post-save: %v (body snippet: %v)", err, body)
	}
	if err := expectElementText(driver, uidValueSelector, oidc.LocalSubject, 10*time.Second); err != nil {
		t.Fatalf("admin uid mismatch after reload: %v", err)
	}
	if err := expectElementText(driver, syncIndicatorSyncedSelector, "Sync status: synced", 30*time.Second); err != nil {
		t.Fatalf("settings sync indicator after reload: %v", err)
	}

	if err := expectInputValue(driver, "input[id$='fallbackPhone']", fallbackValue, 10*time.Second); err != nil {
		t.Fatalf("fallback phone after reload: %v", err)
	}
	if err := expectInputValue(driver, "input[name='authorizers.0.phoneNumber']", authorizerNumber, 10*time.Second); err != nil {
		t.Fatalf("authorizer after reload: %v", err)
	}
	if err := expectInputValue(driver, "input[name='entryCodes.0.code']", entryCodeValue, 10*time.Second); err != nil {
		t.Fatalf("entry code after reload: %v", err)
	}

	reloadedParty, err := browserhelpers.WaitForElement(driver, selenium.ByCSSSelector, "input[type='checkbox'][id$='partyMode']", 10*time.Second)
	if err != nil {
		t.Fatalf("party mode checkbox after reload: %v", err)
	}
	if selected, err := reloadedParty.IsSelected(); err != nil {
		t.Fatalf("read party mode selected state after reload: %v", err)
	} else if selected {
		t.Fatalf("party mode checkbox unexpectedly selected after reload")
	}
}

// WebDriver Clear can leave React's controlled value intact. Select the
// existing text so the first keystroke replaces it with a real input event.
func replaceSetting(driver selenium.WebDriver, input selenium.WebElement, value string) error {
	if _, err := driver.ExecuteScript("arguments[0].select()", []any{input}); err != nil {
		return err
	}
	if err := input.SendKeys(value); err != nil {
		return err
	}
	matches, err := driver.ExecuteScript("return arguments[0].value === arguments[1]", []any{input, value})
	if err != nil {
		return err
	}
	if matches != true {
		return fmt.Errorf("input did not retain the requested value")
	}
	return nil
}

func expectElementText(driver selenium.WebDriver, selector string, expected string, timeout time.Duration) error {
	var value string
	// Outputs can exist while their asynchronous values are still loading.
	err := driver.WaitWithTimeout(func(wd selenium.WebDriver) (bool, error) {
		elem, err := wd.FindElement(selenium.ByCSSSelector, selector)
		if err != nil {
			return false, nil
		}
		value, err = elem.Text()
		if browserhelpers.IsStaleElementErr(err) {
			return false, nil
		}
		return strings.TrimSpace(value) == expected, err
	}, timeout)
	if err != nil {
		return fmt.Errorf("wait for text in %s: got %q want %q: %w", selector, value, expected, err)
	}
	return nil
}

func expectInputValue(driver selenium.WebDriver, selector string, expected string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		elem, err := driver.FindElement(selenium.ByCSSSelector, selector)
		if err != nil {
			time.Sleep(250 * time.Millisecond)
			continue
		}
		val, err := driver.ExecuteScript("return (arguments[0]?.value ?? '').trim();", []any{elem})
		if err != nil {
			return err
		}
		valueStr, _ := val.(string)
		if strings.TrimSpace(valueStr) == expected {
			return nil
		}
		time.Sleep(250 * time.Millisecond)
	}
	return fmt.Errorf("input %s did not reach value %q", selector, expected)
}
