package web_test

import (
	"regexp"
	"testing"
	"time"
)

// The normal answer endpoint accepts elapsed intervals only for a plausible
// visible form. A bogus timing must never invalidate an otherwise valid answer.
func TestStory_LEDGER2_AnswerTiming(t *testing.T) {
	for _, tc := range []struct {
		name, visible, hidden, typing string
		valid                         bool
	}{
		{"first paint", "7000", "2000", "1500", true},
		{"longer than server elapsed", "11000", "0", "0", false},
		{"typing while hidden", "3000", "6000", "4000", false},
		{"missing", "", "", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newWorld(t)
			b := w.browser()
			const email = "timer@example.com"
			b.signUp(email)
			b.addSet("nato-alphabet")
			page := b.mustGet("/study")
			item, ok := b.current(page)
			issued := regexp.MustCompile(`name="issued_ms" value="([0-9]+)"`).FindStringSubmatch(page)
			if !ok || issued == nil {
				t.Fatal("expected a timed answer form")
			}
			w.set(w.now().Add(10 * time.Second))
			b.answer(item, item.Answer, "issued_ms", issued[1], "visible_ms", tc.visible, "hidden_ms", tc.hidden, "typing_ms", tc.typing)
			events, err := w.lib(email).Interactions(ctx, 0, item.ID, 20)
			if err != nil {
				t.Fatal(err)
			}
			for _, e := range events {
				if e.Kind != "review" {
					continue
				}
				if tc.valid {
					if e.Timing == nil || e.DurationMS == nil || *e.DurationMS != 7000 || e.Timing.Elapsed != 10000 || e.Timing.Visible != 7000 || e.Timing.Hidden != 2000 || e.Timing.Typing != 1500 {
						t.Fatalf("wrong timing: %+v", e.Timing)
					}
				} else if e.Timing != nil || e.DurationMS != nil {
					t.Fatal("invalid timing treated as evidence")
				}
				return
			}
			t.Fatalf("missing answer: %+v", events)
		})
	}
}
