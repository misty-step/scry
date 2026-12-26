# What Scry counts

1. **Keep analytics within the listed events and fields**

   1. Scry's own server tells PostHog that something happened and Sentry that something broke. The browser talks to neither. Both are silent without their key and on your own machine.
   2. Every event also carries the host, project, repository, environment, release and route, and `traffic_source` for our own robots. People are a scrambled number, visitors a code that changes daily.
   3. Never anything someone wrote, a title, an answer, an email, or an address with an ID in it.
   4. A browser that sends Do Not Track or Global Privacy Control is not counted. Nor is what its owner's agents and background work do.
   5. Limit event details to these fields.

      | Event | When | Says |
      |---|---|---|
      | `$pageview` | A page opens, in the app or outside it | The route |
      | `signup_completed` | Someone's library is made | |
      | `study_started` | The first answer or lesson after half an hour of neither | `via` app or agent, `scoped` to one topic |
      | `card_reviewed` | An answer is judged | `via`, `exact` (no model needed), `practice`, `outcome`, `ms`, `help`, `how`, `from`; `count` when an agent sends several |
      | `lesson_finished` | A lesson is read to its end | `via`, `took` in seconds, `drawn`, `again` |
      | `question_overruled` | Someone changes or doubts a judgement | `via`, `from`, `to`, `by` exact or model |
      | `topic_made` | The outline of a new topic is done, or has failed for good | `kind`, `ok`, `ideas`, `took` and `first` (question ready) in seconds |
      | `readwise_synced` | Readwise was read | `added`, `daily` |
      | `checkout_started`, `subscription_started` | Stripe's page is opened; Stripe says it was paid | |
      | `push_enabled` | The daily question is turned on for a device | |

2. **Report failures once and expose service health**

   1. An error report has the kind of error, the route, the functions, files and lines of our own code, and the status and code another service gave.
   2. Never the error's text.
   3. Each failure is reported once: exceptions, 5xx replies, jobs that gave up, the clock's work, model calls that failed twice, emails and notifications that did not go out, and errors in the browser.
   4. What fails in a job that is then tried again is reported only if it fails the last time too, or stays missing from what was made.
   5. `/healthz` and `/api/health` say what works, and list in `missing` what is not connected. They reply 503 when nobody could study.
