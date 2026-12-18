package room_test

import (
	"bytes"
	"encoding/json"
	"image/png"
	"os"
	"runtime"
	"testing"
	"time"

	"github.com/tebeka/selenium"
)

func TestReadingRoomInWebKit(t *testing.T) {
	var ports struct {
		Site   string `json:"@@//project/me/zemn/testing/room:site"`
		Driver string `json:"@@//project/me/zemn/testing/room:webdriver"`
	}
	if err := json.Unmarshal([]byte(os.Getenv("ASSIGNED_PORTS")), &ports); err != nil {
		t.Fatal(err)
	}
	browser := "MiniBrowser"
	if runtime.GOOS == "darwin" {
		browser = "safari"
	}
	driver, err := selenium.NewRemote(selenium.Capabilities{"browserName": browser}, "http://localhost:"+ports.Driver)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := driver.Quit(); err != nil {
			t.Error(err)
		}
	})
	// The native WebKit test renders pixels and compiles the full scene on
	// a software GPU in CI. Keep its drawable size independent of the host display.
	if err := driver.ResizeWindow("", 640, 480); err != nil {
		t.Fatal(err)
	}
	origin := "http://localhost:" + ports.Site
	if err := driver.Get(origin + "/room"); err != nil {
		t.Fatal(err)
	}
	if err := driver.WaitWithTimeout(func(w selenium.WebDriver) (bool, error) {
		ready, err := w.ExecuteScript(`const room = document.querySelector('dialog[open][aria-label="Reading room"]');
			return !!room?.querySelector('canvas') && !room.querySelector('[role=status]');`, nil)
		return ready == true, err
	}, 5*time.Minute); err != nil {
		t.Fatalf("reading room did not reach its first frame: %v", err)
	}

	// Read the composited scene. A lost context can leave a correctly sized,
	// accessible canvas on screen with only a single background colour.
	screen, err := driver.Screenshot()
	if err != nil {
		t.Fatal(err)
	}
	frame, err := png.Decode(bytes.NewReader(screen))
	if err != nil {
		t.Fatal(err)
	}
	bounds := frame.Bounds()
	colours := map[[3]uint32]bool{}
	for y := bounds.Dy() / 4; y < 3*bounds.Dy()/4; y += 8 {
		for x := bounds.Dx() / 4; x < 3*bounds.Dx()/4; x += 8 {
			r, g, b, _ := frame.At(x, y).RGBA()
			colours[[3]uint32{r >> 12, g >> 12, b >> 12}] = true
		}
	}
	if len(colours) < 8 {
		t.Fatalf("expected a painted room, saw %d colours in its centre", len(colours))
	}

	shortcut, err := driver.FindElement(selenium.ByXPATH, `//dialog[@open]//button[.="Write a letter"]`)
	if err != nil {
		t.Fatal(err)
	}
	if err := shortcut.SendKeys(selenium.EnterKey); err != nil {
		t.Fatal(err)
	}
	editor, err := driver.FindElement(selenium.ByCSSSelector, `dialog[open][aria-label="Write a letter"] textarea`)
	if err != nil {
		t.Fatal(err)
	}
	if err := editor.SendKeys(selenium.EscapeKey); err != nil {
		t.Fatal(err)
	}
	if visible, err := editor.IsDisplayed(); err != nil || visible {
		t.Fatalf("Escape did not close the letter editor: visible=%v, error=%v", visible, err)
	}
	canvas, err := driver.FindElement(selenium.ByCSSSelector, `dialog[open] canvas[aria-label="Reading room"]`)
	if err != nil {
		t.Fatal(err)
	}
	if err := canvas.SendKeys(selenium.EscapeKey); err != nil {
		t.Fatal(err)
	}
	if err := driver.WaitWithTimeout(func(w selenium.WebDriver) (bool, error) {
		exited, err := w.ExecuteScript(`return location.href === arguments[0] && !document.querySelector('dialog[aria-label="Reading room"]');`, []interface{}{origin + "/"})
		return exited == true, err
	}, 10*time.Second); err != nil {
		t.Fatalf("Escape did not return to the site: %v", err)
	}
}
