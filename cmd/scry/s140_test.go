package main

import (
	"context"
	"testing"

	"scry/internal/auth"
)

// [S140-2] The offline Clerk stand-in (SCRY_TEST_CLERK_STANDIN=1) exists only
// to drive the resolver headed in test mode: it needs the Clerk keys, it
// accepts only "standin-ok.<email>", and live mode refuses to boot with it.
func TestStory_S140_2_ClerkStandInIsTestModeOnly(t *testing.T) {
	t.Run("live mode refuses it", func(t *testing.T) {
		modeEnv(t, "live", liveKeys, map[string]string{"SCRY_TEST_CLERK_STANDIN": "1"})
		failBoot(t, "SCRY_TEST_CLERK_STANDIN is refused with SCRY_MODE=live")
	})
	t.Run("test mode needs the Clerk keys", func(t *testing.T) {
		modeEnv(t, "test", map[string]string{"SCRY_TEST_CLERK_STANDIN": "1"})
		failBoot(t, "SCRY_TEST_CLERK_STANDIN=1 needs CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY")
	})
	t.Run("test mode with Clerk keys verifies stand-in tokens only", func(t *testing.T) {
		modeEnv(t, "test", clerkTestKeys, map[string]string{"SCRY_TEST_CLERK_STANDIN": "1"})
		a, err := tryBuild(t)
		if err != nil {
			t.Fatal(err)
		}
		c, ok := a.Auth.(*auth.Clerk)
		if !ok || c.Resolve == nil {
			t.Fatalf("auth = %T, want Clerk with the stand-in", a.Auth)
		}
		if _, email, err := c.Verify(context.Background(), auth.StandinPrefix+"Learner@Example.com", "http://x"); err != nil || email != "learner@example.com" {
			t.Fatalf("stand-in token: %q %v", email, err)
		}
		for _, bad := range []string{"", "expired", "standin-ok.", "standin-ok.no-at-sign", "eyJhbGciOiJSUzI1NiJ9.e30.sig"} {
			if _, _, err := c.Verify(context.Background(), bad, "http://x"); err == nil {
				t.Fatalf("token %q verified", bad)
			}
		}
	})
	t.Run("without the switch, Clerk verifies with the SDK", func(t *testing.T) {
		modeEnv(t, "test", clerkTestKeys, map[string]string{"SCRY_TEST_CLERK_STANDIN": ""})
		a, err := tryBuild(t)
		if err != nil {
			t.Fatal(err)
		}
		if c, ok := a.Auth.(*auth.Clerk); !ok || c.Resolve != nil {
			t.Fatalf("auth = %T with a stand-in seam set", a.Auth)
		}
	})
}
