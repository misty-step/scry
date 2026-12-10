package web_test

import (
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"regexp"
	"strings"
	"testing"
)

func TestUmberGableThemeTokensAndSemanticContrast(t *testing.T) {
	w := newWorld(t)
	css, _ := staticAsset(t, w, "/static/app.css")
	for _, mode := range []struct {
		selector string
		tokens   []string
	}{
		{":root {", []string{"#ECE7DB", "#F3EFE5", "#1B1A16", "#5E5A4F", "#1B1A1626", "#D23F1E", "#F3EFE5"}},
		{`:root[data-theme="dark"] {`, []string{"#0E1115", "#13171C", "#ECE8DE", "#9AA2AB", "#ECE8DE1F", "#E85B3A", "#0E1115"}},
	} {
		block := cssBlock(t, css, mode.selector)
		for i, name := range []string{"page", "raised", "ink", "ink-muted", "line", "editorial", "on-accent"} {
			has(t, block, "--"+name+": "+mode.tokens[i]+";")
		}
		for _, surface := range []string{"--page", "--raised", "--sunken"} {
			for _, signal := range []string{"--right", "--almost", "--missed", "--hold", "--accent"} {
				minimum := 4.5
				if signal == "--accent" {
					minimum = 3
				}
				if c := contrast(cssToken(t, block, signal), cssToken(t, block, surface)); c < minimum {
					t.Errorf("%s %s against %s: %.2f < %.1f", mode.selector, signal, surface, c, minimum)
				}
			}
		}
		if c := contrast(cssToken(t, block, "--almost"), cssToken(t, block, "--close-fill")); c < 4.5 {
			t.Errorf("%s Almost badge: %.2f", mode.selector, c)
		}
	}
}

func TestUmberGableNoExternalFontURLs(t *testing.T) {
	w := newWorld(t)
	for _, filename := range []string{"app.css", "studio.css", "offline.css"} {
		css, _ := staticAsset(t, w, "/static/"+filename)
		hasNot(t, css, "Geist", "@import")
		for _, url := range regexp.MustCompile(`url\(["']?([^)"']+)`).FindAllStringSubmatch(css, -1) {
			if !strings.HasPrefix(url[1], "/static/") {
				t.Errorf("%s: external URL %q", filename, url[1])
			}
		}
	}
}

func TestUmberGableToggleAndPrepaintFOUCScriptOnEveryView(t *testing.T) {
	w := newWorld(t)
	guest := w.browser()
	script := regexp.MustCompile(`(?s)<script>(.*?)</script>`)
	verify := func(path, page string) {
		t.Helper()
		has(t, page, "data-theme-switch", "data-theme-button", `name="color-scheme"`)
		head, _, ok := strings.Cut(page, "</head>")
		match := script.FindStringSubmatch(head)
		if !ok || match == nil || !strings.Contains(match[1], "scry.guest-theme") ||
			strings.Index(head, match[0]) > strings.Index(head, `rel="stylesheet"`) {
			t.Errorf("%s: missing synchronous theme bootstrap before styles", path)
		}
	}
	for _, path := range []string{"/", "/signin", "/signup"} {
		verify(path, guest.mustGet(path))
	}
	res, err := w.srv.Client().Get(w.srv.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	bootstrap := script.FindStringSubmatch(guest.mustGet("/"))[1]
	hash := sha256.Sum256([]byte(bootstrap))
	has(t, res.Header.Get("Content-Security-Policy"), "'sha256-"+base64.StdEncoding.EncodeToString(hash[:])+"'")
	b := w.browser()
	b.signUp("theme-all-views@example.com")
	b.addSet("nato-alphabet")
	study := b.mustGet("/study")
	item, _ := b.current(study)
	for _, path := range []string{"/library", "/learn", "/study", "/settings", "/billing",
		fmt.Sprintf("/library/ideas/%d", item.IdeaID), fmt.Sprintf("/library/items/%d", item.ID)} {
		verify(path, b.mustGet(path))
	}
	verify("review", b.answer(item, "a practice answer"))
}
