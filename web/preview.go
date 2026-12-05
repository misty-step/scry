// Package web embeds the standalone Scry showcase.
package web

import (
	"embed"
	"io/fs"
	"net/http"
)

const PreviewPath = "/scry-footer-library-preview.html"

//go:embed public
var public embed.FS

func RegisterPreview(mux *http.ServeMux) {
	files, err := fs.Sub(public, "public")
	if err != nil {
		panic(err)
	}
	handler := http.FileServerFS(files)
	mux.Handle("GET "+PreviewPath, handler)
	mux.Handle("GET /scry-preview/{asset}", handler)
}
