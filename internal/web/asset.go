package web

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/andybalholm/brotli"
)

type assetFile struct {
	version, mediaType string
	identity, gzip, br assetRepresentation
}

type assetRepresentation struct {
	body []byte
	etag string
}

func representation(body []byte) assetRepresentation {
	sum := sha256.Sum256(body)
	return assetRepresentation{body, `"` + hex.EncodeToString(sum[:]) + `"`}
}

// Encode the embedded assets once per process. Their decoded content hash
// versions the URL, and each wire representation has its own validator.
var embeddedAssets = sync.OnceValue(func() map[string]assetFile {
	assets := map[string]assetFile{}
	fonts := []string{"fonts/instrument-serif-latin-400-normal.woff2", "fonts/ibm-plex-sans-latin-400-normal.woff2", "fonts/ibm-plex-sans-latin-500-normal.woff2", "fonts/ibm-plex-sans-latin-600-normal.woff2", "fonts/ibm-plex-sans-latin-700-normal.woff2", "fonts/ibm-plex-mono-latin-400-normal.woff2", "fonts/ibm-plex-mono-latin-500-normal.woff2", "fonts/ibm-plex-mono-latin-600-normal.woff2", "fonts/Kalam-400.woff2", "fonts/Kalam-700.woff2"}
	var replacements []string
	for _, name := range fonts {
		body, err := staticFS.ReadFile("static/" + name)
		if err != nil {
			panic(err)
		}
		replacements = append(replacements, "/static/"+name, "/static/"+name+"?v="+representation(body).etag[1:13])
	}
	fontURLs := strings.NewReplacer(replacements...)
	if err := fs.WalkDir(staticFS, "static", func(file string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		name := strings.TrimPrefix(file, "static/")
		body, err := staticFS.ReadFile(file)
		if err != nil {
			return err
		}
		if name == "app.css" {
			body = []byte(fontURLs.Replace(string(body)))
		}
		identity := representation(body)
		ext := path.Ext(name)
		mediaType := mime.TypeByExtension(ext)
		switch ext {
		case ".webmanifest":
			mediaType = "application/manifest+json"
		case ".ico":
			mediaType = "image/x-icon"
		case ".woff2":
			mediaType = "font/woff2"
		}
		if mediaType == "" {
			mediaType = http.DetectContentType(body)
		}
		asset := assetFile{version: identity.etag[1:13], identity: identity, mediaType: mediaType}
		switch ext {
		case ".css", ".js", ".svg", ".webmanifest", ".txt":
			if len(body) >= 256 {
				asset.gzip = compressAsset(body, func(w io.Writer) io.WriteCloser {
					zw, _ := gzip.NewWriterLevel(w, gzip.BestCompression)
					return zw
				})
				asset.br = compressAsset(body, func(w io.Writer) io.WriteCloser { return brotli.NewWriterLevel(w, 6) })
			}
		}
		assets[name] = asset
		return nil
	}); err != nil {
		panic(err)
	}
	return assets
})

func compressAsset(body []byte, compressor func(io.Writer) io.WriteCloser) assetRepresentation {
	var buf bytes.Buffer
	w := compressor(&buf)
	if _, err := w.Write(body); err != nil {
		panic(err)
	}
	if err := w.Close(); err != nil {
		panic(err)
	}
	return representation(buf.Bytes())
}

func assetURL(name string) string {
	u := "/static/" + name
	if asset, ok := embeddedAssets()[name]; ok {
		u += "?v=" + asset.version
	}
	return u
}

func serveAsset(w http.ResponseWriter, r *http.Request, assets map[string]assetFile) {
	name := strings.TrimPrefix(r.URL.Path, "/static/")
	asset, ok := assets[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	cache := "public, max-age=300"
	if r.URL.Query().Get("v") == asset.version {
		cache = "public, max-age=31536000, immutable"
	}
	w.Header().Set("Cache-Control", cache)
	w.Header().Set("Content-Type", asset.mediaType)
	rep := asset.identity
	if asset.gzip.body != nil {
		w.Header().Add("Vary", "Accept-Encoding")
		q := encodingQualities(r.Header.Get("Accept-Encoding"))
		switch {
		case q.br > 0 && q.br >= q.gzip:
			w.Header().Set("Content-Encoding", "br")
			rep = asset.br
		case q.gzip > 0:
			w.Header().Set("Content-Encoding", "gzip")
			rep = asset.gzip
		}
	}
	w.Header().Set("ETag", rep.etag)
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(rep.body))
}

type compressionQualities struct{ gzip, br float64 }

func encodingQualities(header string) compressionQualities {
	gz, br, wildcard := -1.0, -1.0, 0.0
	for entry := range strings.SplitSeq(header, ",") {
		name, weight, hasWeight := strings.Cut(entry, ";")
		q := 1.0
		if hasWeight {
			value, ok := strings.CutPrefix(strings.TrimSpace(weight), "q=")
			parsed, err := strconv.ParseFloat(value, 64)
			q = 0
			if ok && err == nil && parsed >= 0 && parsed <= 1 {
				q = parsed
			}
		}
		switch strings.ToLower(strings.TrimSpace(name)) {
		case "gzip":
			gz = q
		case "br":
			br = q
		case "*":
			wildcard = q
		}
	}
	if gz < 0 {
		gz = wildcard
	}
	if br < 0 {
		br = wildcard
	}
	return compressionQualities{gz, br}
}

var pageBuffers = sync.Pool{New: func() any { return new(bytes.Buffer) }}
var pageGzip = sync.Pool{New: func() any {
	zw, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return zw
}}

func writeHTML(w http.ResponseWriter, r *http.Request, status int, body []byte, personalized bool) error {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Add("Vary", "Accept-Encoding")
	// Personalized pages contain CSRF tokens. Compress only navigations from
	// the address bar and requests initiated within the app's origin.
	if personalized {
		h.Add("Vary", "Sec-Fetch-Site")
	}
	site := r.Header.Get("Sec-Fetch-Site")
	firstParty := !personalized || site == "same-origin" || site == "none"
	if firstParty && encodingQualities(r.Header.Get("Accept-Encoding")).gzip > 0 {
		h.Set("Content-Encoding", "gzip")
		w.WriteHeader(status)
		zw := pageGzip.Get().(*gzip.Writer)
		zw.Reset(w)
		_, writeErr := zw.Write(body)
		closeErr := zw.Close()
		zw.Reset(io.Discard)
		pageGzip.Put(zw)
		if writeErr != nil {
			return writeErr
		}
		return closeErr
	}
	w.WriteHeader(status)
	_, err := w.Write(body)
	return err
}
