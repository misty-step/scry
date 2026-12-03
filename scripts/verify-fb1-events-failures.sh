#!/usr/bin/env bash
# [FB-1] Delivery never touches the learner's submission — real-binary
# terminal walkthrough of the failure paths, against scripts/fb1-receiver.mjs:
#   A. a failing target (503, 503) is retried with growing waits, then delivered once
#   B. a slow target (4 s) never delays the 201
#   C. an unreachable target leaves the event pending across a process restart,
#      and the restarted process delivers it with the same event ID
#   D. with the secret unset, no event is queued and nothing is sent
# The exhausted-attempts path (about three hours of real backoff) is covered by
# TestFB1_FailingTargetRetriesWithBoundedBackoffThenKeepsEventFailed.
#
#   scripts/verify-fb1-events-failures.sh <scry-binary> <transcript-file>
set -euo pipefail
BIN=${1:?scry binary}
OUT=${2:?transcript file}
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
trap 'kill $(cat "$WORK"/*.pid 2>/dev/null) 2>/dev/null || true; rm -rf "$WORK"' EXIT
umask 077
head -c 32 /dev/urandom | base64 | tr -d '=+/' > "$WORK/secret"
SP=18093 RP=18094
ORIGIN=http://127.0.0.1:$SP
TARGET="http://127.0.0.1:$RP/hooks/scry?route=feedback"
exec > >(tee "$OUT") 2>&1

say() { printf '\n== %s\n' "$*"; }
now() { date -u +%H:%M:%S; }
receiver() { # fail_first delay_ms
  FB1_SECRET=$(cat "$WORK/secret") FB1_FAIL_FIRST=$1 FB1_DELAY_MS=$2 \
    node "$HERE/fb1-receiver.mjs" $RP "$WORK/receiver.jsonl" >> "$WORK/receiver.out" 2>&1 < /dev/null &
  echo $! > "$WORK/receiver.pid"; sleep 0.5
  echo "[$(now)] receiver up (fail_first=$1 delay_ms=$2)"
}
stop_receiver() { kill "$(cat "$WORK/receiver.pid")"; rm "$WORK/receiver.pid"; sleep 0.3; echo "[$(now)] receiver stopped (target unreachable)"; }
scry() { # secret-or-empty
  SCRY_MODE=test SCRY_DB="$WORK/scry.db" PORT=$SP SCRY_FEEDBACK_WEBHOOK_URL="$TARGET" SCRY_FEEDBACK_WEBHOOK_SECRET="$1" \
    "$BIN" >> "$WORK/scry.log" 2>&1 < /dev/null &
  echo $! > "$WORK/scry.pid"
  for _ in $(seq 60); do curl -sf "$ORIGIN/healthz" > /dev/null && break; sleep 0.25; done
  echo "[$(now)] scry up: $(health)"
}
stop_scry() { kill -TERM "$(cat "$WORK/scry.pid")"; while kill -0 "$(cat "$WORK/scry.pid")" 2>/dev/null; do sleep 0.1; done; rm "$WORK/scry.pid"; echo "[$(now)] scry stopped (SIGTERM)"; }
health() { curl -s "$ORIGIN/healthz" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(json.dumps({k: d[k] for k in ("status","environment","release","feedback_events")}))'; }
signup() {
  curl -s -c "$WORK/jar" -b "$WORK/jar" -o /dev/null -d "email=fail-$RANDOM$RANDOM@example.test&password=failpassword123&tz=UTC" "$ORIGIN/signup"
  CSRF=$(curl -s -c "$WORK/jar" -b "$WORK/jar" "$ORIGIN/settings" | grep -o 'name="csrf" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"$//')
}
submit() { # note path
  local r; r=$(curl -s -c "$WORK/jar" -b "$WORK/jar" -H "X-CSRF-Token: $CSRF" -H 'Content-Type: application/json' \
    -d "{\"note\":\"$1\",\"path\":\"$2\"}" -w ' HTTP %{http_code} in %{time_total}s' "$ORIGIN/settings/feedback")
  echo "[$(now)] learner submits \"$1\" -> $r"
}
outbox() { echo "[$(now)] outbox:"; sqlite3 -header -column "$WORK/scry.db" \
  "SELECT id, feedback_id, status, attempts, last_error, CASE WHEN status='pending' THEN (next_attempt_at - strftime('%s','now')) || 's' ELSE '' END AS next_in FROM feedback_events ORDER BY rowid"; }
feedback_rows() { sqlite3 "$WORK/scry.db" "SELECT count(*) FROM feedback"; }
deliveries() { echo "[$(now)] receiver saw:"; python3 -c '
import json,sys
for l in open(sys.argv[1]):
    d=json.loads(l); e=d.get("event",{})
    print("  ", d["at"][11:19], d["method"], "sig_ok=%s" % d["sigOk"], "status=%s" % d["status"], "event", e.get("id"), "feedback", e.get("feedback_id"))
' "$WORK/receiver.jsonl" 2>/dev/null || echo "   (nothing)"; }
wait_status() { # feedback_id status timeout_s
  for _ in $(seq $(( $3 * 2 ))); do
    [ "$(sqlite3 "$WORK/scry.db" "SELECT status FROM feedback_events WHERE feedback_id=$1")" = "$2" ] && return 0; sleep 0.5
  done; echo "TIMEOUT waiting for feedback $1 -> $2"; return 1
}
wait_attempts() { # feedback_id attempts timeout_s
  for _ in $(seq $(( $3 * 2 ))); do
    [ "$(sqlite3 "$WORK/scry.db" "SELECT attempts FROM feedback_events WHERE feedback_id=$1")" -ge "$2" ] && return 0; sleep 0.5
  done; echo "TIMEOUT waiting for feedback $1 attempts>=$2"; return 1
}

echo "FB-1 failure-path walkthrough, $(date -u +%FT%TZ)"
say "A. Failing target: 503, 503, then 202"
receiver 2 0
scry "$(cat "$WORK/secret")"
signup
submit "A: the target is failing" /study
wait_attempts 1 1 10; outbox
wait_attempts 1 2 60; outbox
wait_status 1 delivered 90; outbox
deliveries
echo "feedback rows: $(feedback_rows) (one submission, never re-saved)"

say "B. Slow target: the receiver takes 4 s to answer"
stop_receiver; receiver 0 4000
submit "B: the target is slow" /library
outbox
wait_status 2 delivered 30; outbox

say "C. Unreachable target, then a restart"
stop_receiver
submit "C: nobody is listening" /study
wait_attempts 3 1 20; outbox
stop_scry
receiver 0 0
scry "$(cat "$WORK/secret")"
outbox
wait_status 3 delivered 60; outbox
deliveries

say "D. Secret unset: events off"
stop_scry
scry ""
grep -h 'feedback events are off' "$WORK/scry.log" | tail -1
submit "D: no secret configured" /study
sleep 3
echo "outbox rows for feedback 4: $(sqlite3 "$WORK/scry.db" "SELECT count(*) FROM feedback_events WHERE feedback_id=4")"
echo "receiver deliveries total: $(wc -l < "$WORK/receiver.jsonl")"

say "E. The secret appears nowhere"
S=$(cat "$WORK/secret")
echo "secret in scry log: $(grep -c -F "$S" "$WORK/scry.log" || true); in outbox: $(sqlite3 "$WORK/scry.db" "SELECT count(*) FROM feedback_events WHERE instr(body, '$S')>0"); in healthz: $(curl -s "$ORIGIN/healthz" | grep -c -F "$S" || true); target path in log: $(grep -c 'route=feedback' "$WORK/scry.log" || true)"
echo "delivery log lines:"
grep -h '"feedback event' "$WORK/scry.log" | python3 -c '
import json,sys
for l in sys.stdin:
    d=json.loads(l); print("  ", d["time"][11:19], d["level"], d["msg"], {k:v for k,v in d.items() if k in ("event_id","feedback_id","attempt","reason","retry_in")})'
echo; echo "WALKTHROUGH COMPLETE"
