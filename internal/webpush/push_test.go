package webpush

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"scry/internal/store"
)

type routeFixture func(*http.Request) (*http.Response, error)

func (f routeFixture) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestFB1_VAPIDAdapterEncryptsAndRecognizesProviderRevocation(t *testing.T) {
	vapid, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	encode := base64.RawURLEncoding.EncodeToString
	s, err := New(encode(vapid.PublicKey().Bytes()), encode(vapid.Bytes()), "https://scry.example.test")
	if err != nil {
		t.Fatal(err)
	}
	device, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	sub := store.PushSubscription{Endpoint: "https://fcm.googleapis.com/fcm/send/fixture",
		P256DH: encode(device.PublicKey().Bytes()), Auth: encode(make([]byte, 16))}
	s.options.HTTPClient.(*http.Client).Transport = routeFixture(func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		if r.Method != "POST" || r.Header.Get("Content-Encoding") != "aes128gcm" ||
			!strings.HasPrefix(r.Header.Get("Authorization"), "vapid t=") || r.Header.Get("TTL") != "900" ||
			bytes.Contains(body, []byte(`{"due":2}`)) || len(body) < 100 {
			t.Fatal("wrong delivery format")
		}
		return &http.Response{StatusCode: 410, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	if err := s.Send(context.Background(), sub, []byte(`{"due":2}`)); !errors.Is(err, ErrGone) {
		t.Fatalf("expired provider subscription: %v", err)
	}
	for _, endpoint := range []string{
		"http://fcm.googleapis.com/fcm/send/fixture", "https://example.test/fcm/send/fixture",
		"https://fcm.googleapis.com/fcm/send/%2e%2e/other", "https://fcm.googleapis.com/v1/messages:send",
		"https://fcm.googleapis.com:8443/fcm/send/fixture",
	} {
		if ValidEndpoint(endpoint) {
			t.Errorf("accepted unsupported push endpoint: %s", endpoint)
		}
	}
	if _, err := New("invalid", "", "https://scry.example.test"); err == nil {
		t.Fatal("partial invalid VAPID config was accepted")
	}
}
