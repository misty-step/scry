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
	"strconv"
	"strings"
	"testing"
	"time"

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
	sub := store.PushSubscription{Endpoint: "https://fcm.googleapis.com/wp/fixture",
		P256DH: encode(device.PublicKey().Bytes()), Auth: encode(make([]byte, 16))}
	status := http.StatusGone
	ttl := 15 * time.Minute
	s.options.HTTPClient.(*http.Client).Transport = routeFixture(func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		if r.Method != "POST" || r.Header.Get("Content-Encoding") != "aes128gcm" ||
			!strings.HasPrefix(r.Header.Get("Authorization"), "vapid t=") || r.Header.Get("TTL") != strconv.Itoa(int(ttl.Seconds())) ||
			bytes.Contains(body, []byte(`{"due":2}`)) || len(body) < 100 {
			t.Fatal("wrong delivery format")
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	for _, code := range []int{http.StatusGone, http.StatusNotFound, http.StatusCreated, http.StatusServiceUnavailable} {
		status = code
		err := s.Send(context.Background(), sub, []byte(`{"due":2}`), ttl)
		switch code {
		case http.StatusGone, http.StatusNotFound:
			if !errors.Is(err, ErrGone) {
				t.Errorf("expired provider subscription (HTTP %d): %v", code, err)
			}
		case http.StatusCreated:
			if err != nil {
				t.Errorf("provider accepted push: %v", err)
			}
		default:
			if err == nil || errors.Is(err, ErrGone) {
				t.Errorf("provider HTTP %d should preserve the subscription: %v", code, err)
			}
		}
	}
	status = http.StatusCreated
	for _, ttl = range []time.Duration{time.Minute, 25 * time.Second, 0, 15 * time.Minute} {
		if err := s.Send(context.Background(), sub, []byte(`{"due":2}`), ttl); err != nil {
			t.Fatalf("provider rejected TTL %s: %v", ttl, err)
		}
	}
	for _, endpoint := range []string{
		"http://fcm.googleapis.com/fcm/send/fixture", "https://example.test/fcm/send/fixture",
		"https://fcm.googleapis.com/fcm/send/%2e%2e/other", "https://fcm.googleapis.com/v1/messages:send",
		"https://fcm.googleapis.com:8443/fcm/send/fixture",
		"https://web.push.apple.com.example.org/device", "https://web.push.apple.com:42/device",
	} {
		if ValidEndpoint(endpoint) {
			t.Errorf("accepted unsupported push endpoint: %s", endpoint)
		}
	}
	if !ValidEndpoint("https://regional.web.push.apple.com/device") {
		t.Fatal("an Apple push subdomain was rejected")
	}
	if _, err := New("invalid", "", "https://scry.example.test"); err == nil {
		t.Fatal("partial invalid VAPID config was accepted")
	}
}
