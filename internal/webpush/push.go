// Package webpush is Scry's optional VAPID delivery adapter.
package webpush

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	push "github.com/SherClockHolmes/webpush-go"

	"scry/internal/store"
)

var ErrGone = errors.New("push subscription gone")
var ErrEndpoint = errors.New("unsupported push service")

// ValidEndpoint limits outbound traffic to known push service hosts. It
// also confines requests on shared API origins to subscription paths.
func ValidEndpoint(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || len(endpoint) > 2048 || u.Scheme != "https" || u.User != nil ||
		u.RawPath != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return false
	}
	// No encoded segments, traversal, ports or redirects.
	for _, r := range u.Path {
		if !strings.ContainsRune("/-_:.~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", r) {
			return false
		}
	}
	if strings.Contains(u.Path, "..") || strings.Contains(u.Path, "//") {
		return false
	}
	hasToken := func(prefix string) bool {
		return strings.HasPrefix(u.Path, prefix) && len(u.Path) > len(prefix)
	}
	switch u.Host {
	case "fcm.googleapis.com":
		return hasToken("/fcm/send/") || hasToken("/wp/")
	case "android.googleapis.com":
		return hasToken("/fcm/send/")
	case "updates.push.services.mozilla.com":
		return hasToken("/wpush/v2/")
	}
	// Apple documents provider endpoints on subdomains of push.apple.com.
	return strings.HasSuffix(u.Host, ".push.apple.com") && len(u.Path) > 1
}

func ValidAuth(secret string) bool {
	b, err := base64.RawURLEncoding.DecodeString(secret)
	return err == nil && len(b) == 16 && base64.RawURLEncoding.EncodeToString(b) == secret
}

func ValidKeys(public, auth string) bool {
	b, err := base64.RawURLEncoding.DecodeString(public)
	if err != nil || len(b) != 65 || !ValidAuth(auth) {
		return false
	}
	_, err = ecdh.P256().NewPublicKey(b)
	return err == nil
}

type Service struct {
	public  string
	options push.Options
}

func New(public, private, subject string) (*Service, error) {
	u, err := url.Parse(subject)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return nil, errors.New("VAPID contact must be a public HTTPS URL")
	}
	b, err := base64.RawURLEncoding.DecodeString(private)
	if err != nil {
		return nil, errors.New("invalid VAPID key pair")
	}
	// Browsers expect SEC1 uncompressed public keys. Some VAPID generators
	// serialize the private scalar without its leading zero bytes.
	if len(b) < 32 {
		b = append(make([]byte, 32-len(b)), b...)
	}
	key, err := ecdh.P256().NewPrivateKey(b)
	if err != nil || base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()) != public {
		return nil, errors.New("invalid VAPID key pair")
	}
	return &Service{public: public, options: push.Options{
		Subscriber: subject, VAPIDPublicKey: public, VAPIDPrivateKey: base64.RawURLEncoding.EncodeToString(b),
		Urgency: push.UrgencyNormal,
		HTTPClient: &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	}}, nil
}

func (s *Service) PublicKey() string { return s.public }

func (s *Service) Send(ctx context.Context, sub store.PushSubscription, payload []byte, ttl time.Duration) error {
	if !ValidEndpoint(sub.Endpoint) || !ValidKeys(sub.P256DH, sub.Auth) {
		return ErrEndpoint
	}
	options := s.options
	options.TTL = int(ttl / time.Second)
	res, err := push.SendNotificationWithContext(ctx, payload, &push.Subscription{Endpoint: sub.Endpoint,
		Keys: push.Keys{P256dh: sub.P256DH, Auth: sub.Auth}}, &options)
	if err != nil {
		// A transport error can include the entire subscription URL.
		return errors.New("push delivery transport failure")
	}
	res.Body.Close()
	switch {
	case res.StatusCode >= 200 && res.StatusCode < 300:
		return nil
	case res.StatusCode == http.StatusGone || res.StatusCode == http.StatusNotFound:
		return ErrGone
	default:
		return fmt.Errorf("push service returned HTTP %d", res.StatusCode)
	}
}

// Fixture exposes a valid application key with no outbound delivery.
type Fixture struct{ Key string }

func (f Fixture) PublicKey() string                                                       { return f.Key }
func (Fixture) Send(context.Context, store.PushSubscription, []byte, time.Duration) error { return nil }
