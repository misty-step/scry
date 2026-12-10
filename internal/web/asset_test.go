package web

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/andybalholm/brotli"
)

func TestVersionedAssetsNegotiateCompressionAndRevalidate(t *testing.T) {
	assets := embeddedAssets()
	fetch := func(url, accept, tag string) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, url, nil)
		r.Header.Set("Accept-Encoding", accept)
		r.Header.Set("If-None-Match", tag)
		serveAsset(w, r, assets)
		return w
	}
	url := assetURL("app.css")
	plain := fetch(url, "br;q=0, gzip;q=0", "")
	if plain.Code != 200 || plain.Header().Get("Content-Encoding") != "" ||
		!strings.Contains(plain.Header().Get("Cache-Control"), "immutable") ||
		!strings.Contains(plain.Body.String(), assetURL("fonts/ibm-plex-sans-latin-400-normal.woff2")) {
		t.Fatalf("identity versioned CSS: %d %v", plain.Code, plain.Header())
	}
	if stale := fetch("/static/app.css?v=stale", "", ""); strings.Contains(stale.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("stale URL received an immutable cache policy: %v", stale.Header())
	}
	for _, tc := range []struct{ accept, encoding string }{
		{"gzip, br;q=0.1", "gzip"}, {"gzip, br", "br"}, {"*;q=1, br;q=0", "gzip"},
	} {
		t.Run(tc.accept, func(t *testing.T) {
			got := fetch(url, tc.accept, "")
			tag := got.Header().Get("ETag")
			if got.Code != 200 || tag == "" || tag == plain.Header().Get("ETag") ||
				got.Header().Get("Content-Encoding") != tc.encoding || got.Header().Get("Vary") != "Accept-Encoding" {
				t.Fatalf("encoded CSS: %d %v", got.Code, got.Header())
			}
			var r io.Reader = brotli.NewReader(got.Body)
			if tc.encoding == "gzip" {
				z, err := gzip.NewReader(got.Body)
				if err != nil {
					t.Fatal(err)
				}
				defer z.Close()
				r = z
			}
			body, err := io.ReadAll(r)
			if err != nil || !bytes.Equal(body, plain.Body.Bytes()) {
				t.Fatalf("decoded CSS differs from identity: %v", err)
			}
			cached := fetch(url, tc.accept, tag)
			if cached.Code != http.StatusNotModified || cached.Body.Len() != 0 {
				t.Fatalf("conditional %s returned %d and %d bytes", tc.encoding, cached.Code, cached.Body.Len())
			}
			if other := fetch(url, "identity", tag); other.Code != 200 {
				t.Fatalf("variant validator matched identity: %d", other.Code)
			}
		})
	}
}

func TestPersonalizedHTMLNegotiatesGzipForFirstPartyRequests(t *testing.T) {
	for _, tc := range []struct{ site, encoding string }{
		{"same-origin", "gzip"}, {"none", "gzip"}, {"cross-site", ""}, {"same-site", ""}, {"", ""},
	} {
		t.Run(tc.site, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/study", nil)
			r.Header.Set("Accept-Encoding", "gzip")
			r.Header.Set("Sec-Fetch-Site", tc.site)
			w := httptest.NewRecorder()
			want := []byte("<html>Authenticated Study</html>")
			if err := writeHTML(w, r, http.StatusOK, want, true); err != nil {
				t.Fatal(err)
			}
			if w.Header().Get("Content-Encoding") != tc.encoding || w.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("unexpected HTML headers: %v", w.Header())
			}
			var rbody io.Reader = w.Body
			if tc.encoding == "gzip" {
				z, err := gzip.NewReader(w.Body)
				if err != nil {
					t.Fatal(err)
				}
				defer z.Close()
				rbody = z
			}
			got, err := io.ReadAll(rbody)
			if err != nil || !bytes.Equal(got, want) {
				t.Fatalf("HTML changed on the wire: %q, %v", got, err)
			}
		})
	}
}
