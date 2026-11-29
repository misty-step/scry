package web

import (
	"crypto/sha256"
	"encoding/hex"
	"sync"
)

var assetURLs sync.Map

// assetURL is /static/<name> with a ?v= of the embedded file's content
// hash. Static files are cached for five minutes, so a returning browser
// would otherwise run a pre-deploy script against the new markup; a new
// hash makes it fetch the deployed file at once.
func assetURL(name string) string {
	if u, ok := assetURLs.Load(name); ok {
		return u.(string)
	}
	u := "/static/" + name
	if b, err := staticFS.ReadFile("static/" + name); err == nil {
		sum := sha256.Sum256(b)
		u += "?v=" + hex.EncodeToString(sum[:6])
	}
	assetURLs.Store(name, u)
	return u
}
