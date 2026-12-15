---
surface: https://scry.mistystep.io/signin
covers: [internal/auth, internal/web, cmd/scry]
checks:
  - test: go test ./internal/auth ./internal/web ./cmd/scry
---
# Start and recover a verified account

## Journey

Open the public page, start the trial, verify your email and begin Study. If you forget your password, recover access by email.

## Contracts

The illustrated landing page opens with “Remember everything.” and explains how Scry turns a topic into practice. One trial action leads to `/signup`, with the duration, card policy and monthly price in view. Returning learners can sign in from the header. Both links work without script. Practice starts in Study.

The installable shell opens daily recall and caches only public offline assets. The seven-day trial starts at signup with no payment card. Verified email gates Study and Billing. Returning learners can reset a password by email. A valid signed-in arrival resolves directly to the intended screen, with explicit recovery on failure.

Sign in keeps the form and focus rings inside the screen, shows progress from submission through redirect and recovers on an error or a change of step. The public footer links to Misty Step.

Live auth uses Clerk and server-verified sessions. Test boot uses the local adapter with no keys, or a matched Clerk development pair when both keys are present. Live and development keys never mix. Live use of development keys is an explicit staged cutover visible in health. Provider credentials come from the environment, and demo credentials stay out of public forms and logs. See [the full account and landing contract](../overview.md#user-stories) and [the visual states](../../DESIGN.md#landing).
