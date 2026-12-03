---
proof: property
check: go test -count=1 ./internal/web -run 'TestUX_F1_|TestFB1_Feedback|TestFB1_FailingTarget|TestFB1_SlowTarget|TestFB1_NoEventWithout'
covers: internal/web internal/app internal/store
---
# Send signed feedback to Chimera

From any signed-in page I can open Feedback from a quiet control in the footer below the main content. It captures the view I am looking at in my own browser, with no server and no network, and only that preview is attached. Each saved note also becomes one `feedback.created` webhook to Chimera, signed with HMAC-SHA256 and sent from a durable outbox that retries on failure ([FB-1]). Sending never slows down or loses my submission, and the event never carries the screenshot, an email address or a secret.
