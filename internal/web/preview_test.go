package web_test

import (
	"io"
	"net/http"
	"strings"
	"testing"

	preview "scry/web"
)

func TestShowcasePublicAndSelfHostedWithProviderCSPEnabled(t *testing.T) {
	rig := newCSPRig(t, true, true)
	for _, asset := range []struct {
		path, contentType string
	}{
		{preview.PreviewPath, "text/html"},
		{"/scry-preview/preview.css", "text/css"},
		{"/scry-preview/preview.js", "javascript"},
		{"/scry-preview/instrument-serif.woff2", "font/woff2"},
		{"/scry-preview/instrument-serif-italic.woff2", "font/woff2"},
		{"/scry-preview/plex-sans.woff2", "font/woff2"},
		{"/scry-preview/plex-mono-regular.woff2", "font/woff2"},
		{"/scry-preview/plex-mono-medium.woff2", "font/woff2"},
		{"/favicon.ico", "image/"},
	} {
		t.Run(asset.path, func(t *testing.T) {
			resp, err := noRedirect().Get(rig.srv.URL + asset.path)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if got := resp.Header.Get("Content-Type"); resp.StatusCode != http.StatusOK || !strings.Contains(got, asset.contentType) {
				t.Fatalf("status %d, Content-Type %q", resp.StatusCode, got)
			}
			if asset.path != preview.PreviewPath {
				return
			}
			body, err := io.ReadAll(resp.Body)
			if err != nil {
				t.Fatal(err)
			}
			has(t, string(body), "scry-preview/preview.css", "scry-preview/preview.js", "Memory colophon")
			policy := parseCSP(t, resp.Header.Get("Content-Security-Policy"))
			for _, directive := range []string{"script-src", "style-src", "font-src", "connect-src"} {
				sources := policy[directive]
				if len(sources) != 1 || sources[0] != "'self'" {
					t.Errorf("%s = %v, want only 'self'", directive, sources)
				}
			}
		})
	}
}
