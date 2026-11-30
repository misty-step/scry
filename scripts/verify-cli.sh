#!/usr/bin/env bash
# verify-cli.sh: proves scry-cli ([AX-2]) and the headless API ([AX-1]) on
# the real running path.
#
# It builds bin/scry and bin/scry-cli, starts the real server in test mode
# on a throwaway database, signs two learners up the way a browser does,
# makes each an API token in Settings, and then drives everything through
# scry-cli --json: health, add, list, search, get, due, review, a retried
# review (mid-session and on the last due card), explain, edit, snooze,
# delete, restore, stats, Again on an exact text, the auth failures and
# two-learner isolation; then raw requests with bytes after the JSON value,
# an out-of-order answer that leaves an exact text's Again up, Again bodies
# without an answer, a retried answer to the card a browser put back up
# with Again (the session's last card, a new card due since), an https
# server redirecting the CLI to plain http, and plain http upgraded to
# https that then moves to another https port of the same host (needs
# python3 and openssl for those two; the bearer must never get there).
# Every step checks the exit code and the JSON.
#
# Tokens are kept in 0600 files under a temp directory and are never
# printed; the last step greps the whole transcript and the server's log to
# prove it. Needs go, curl and jq. No keys, no network beyond localhost.
#
#   scripts/verify-cli.sh            # exit 0 when every check passes
#   PORT=8791 scripts/verify-cli.sh  # pick the port
set -uo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
chmod 700 "$work"
port=${PORT:-8791}
export SCRY_URL="http://127.0.0.1:$port"
cli="$root/bin/scry-cli"
log="$work/transcript.log"
pass=0
fail=0
server_pid=""

cleanup() {
  [ -n "$server_pid" ] && kill "$server_pid" 2>/dev/null && wait "$server_pid" 2>/dev/null
  if [ -n "${KEEP_TRANSCRIPT:-}" ]; then cp "$log" "$KEEP_TRANSCRIPT" 2>/dev/null; fi
  rm -rf "$work"
}
trap cleanup EXIT

say() { printf '%s\n' "$*" | tee -a "$log"; }

# run WHO WANT_EXIT JQ_FILTER -- scry-cli args...
# WHO is ada, bob, none (no token) or bad (a wrong token). On success the
# JSON is on stdout; on failure it is on stderr. JQ_FILTER must be true.
out=""
run() {
  local who=$1 want=$2 filter=$3
  shift 4
  local token=""
  case $who in
    ada | bob | cy | dee) token=$(cat "$work/$who.token") ;;
    bad) token="scry_this_is_not_a_real_token_0000" ;;
  esac
  local stdout stderr code
  stdout=$(SCRY_API_TOKEN="$token" "$cli" --json "$@" 2>"$work/stderr")
  code=$?
  stderr=$(cat "$work/stderr")
  out=$stdout
  [ "$code" -ne 0 ] && out=$stderr
  local shown="${out:0:230}"
  [ "${#out}" -gt 230 ] && shown="$shown…"
  if [ "$code" -eq "$want" ] && printf '%s' "$out" | jq -e "$filter" >/dev/null 2>&1; then
    pass=$((pass + 1))
    say "ok   [$who] scry-cli --json $* → exit $code"
    say "       $shown"
  else
    fail=$((fail + 1))
    say "FAIL [$who] scry-cli --json $* → exit $code (want $want and: $filter)"
    say "       stdout: $stdout"
    say "       stderr: $stderr"
  fi
  # A failure must leave stdout empty; a success must leave stderr empty.
  if { [ "$code" -ne 0 ] && [ -n "$stdout" ]; } || { [ "$code" -eq 0 ] && [ -n "$stderr" ]; }; then
    fail=$((fail + 1))
    say "FAIL [$who] scry-cli $*: stdout carries results only, stderr errors only"
  fi
}

field() { printf '%s' "$out" | jq -r "$1"; }

check() { # check DESCRIPTION command...
  local what=$1
  shift
  if "$@" >/dev/null 2>&1; then
    pass=$((pass + 1))
    say "ok   $what"
  else
    fail=$((fail + 1))
    say "FAIL $what"
  fi
}

say "== build"
(cd "$root" && make build >/dev/null) || { say "FAIL make build"; exit 1; }
say "ok   make build: $("$cli" version)"

say "== start the real server (test mode, throwaway database, scripted verdicts: almost, correct, incorrect)"
SCRY_MODE=test SCRY_DB="$work/scry.db" PORT="$port" SCRY_TEST_JUDGMENTS=close,right,missed \
  "$root/bin/scry" >"$work/server.log" 2>&1 &
server_pid=$!
for _ in $(seq 1 120); do
  "$cli" health >/dev/null 2>&1 && break
  sleep 0.5
done

say "== health (no token)"
run none 0 '.status == "ok" and .database == "ok" and .mode == "test"' -- health

say "== two learners sign up in the browser's way and each makes a token in Settings"
signup() { # signup EMAIL NAME
  local jar="$work/$2.jar"
  curl -s -c "$jar" -b "$jar" -o /dev/null "$SCRY_URL/signup"
  curl -s -c "$jar" -b "$jar" -o /dev/null -L --data-urlencode "email=$1" --data-urlencode "password=correct horse battery" "$SCRY_URL/signup"
  local csrf
  csrf=$(curl -s -c "$jar" -b "$jar" "$SCRY_URL/settings" | grep -o 'name="csrf" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//')
  (umask 077 && curl -s -c "$jar" -b "$jar" --data-urlencode "csrf=$csrf" --data-urlencode "name=verify-cli" "$SCRY_URL/settings/tokens" |
    grep -o 'scry_[A-Za-z0-9_-]\{20,\}' | head -1 >"$work/$2.token")
  [ "$(wc -c <"$work/$2.token")" -gt 20 ]
}
check "ada@example.com signed up; token saved to a 0600 file (not shown)" signup ada@example.com ada
check "bob@example.com signed up; token saved to a 0600 file (not shown)" signup bob@example.com bob

say "== auth errors"
run none 2 '.exit == 2 and (.error | test("SCRY_API_TOKEN"))' -- stats
run bad 3 '.exit == 3 and .status == 401' -- stats
run bad 3 '.exit == 3 and .status == 401' -- items add --question "Q?" --answer "A" --idea "I"
SCRY_URL="http://127.0.0.1:1" run ada 7 '.exit == 7 and (.error | test("cannot reach"))' -- stats

say "== add (flags, then a batch on stdin)"
run ada 0 '.library.items == 0 and .learner.email == "ada@example.com" and .plan.access == true' -- stats
run ada 0 '.added == 1 and (.ids | length) == 1' -- items add --question "What does velocity add to speed?" --answer "Direction" --idea "Physics" --source "verify-cli" --tag mechanics
velocity=$(field '.ids[0]')
printf '%s' '[{"question":"What is the SI unit of force?","answer":"The newton","idea":"Physics"},{"question":"Who wrote the Meditations?","answer":"Marcus Aurelius","idea":"Stoicism"}]' >"$work/cards.json"
run ada 0 '.added == 2' -- items add --file "$work/cards.json"
run ada 5 '.exit == 5 and .status == 422 and (.error | test("needs an answer"))' -- items add --question "No answer?" --answer " " --idea "X"

say "== list, search, get, ideas"
run ada 0 '.total == 3 and (.items | length) == 3 and .items[0].schedule.new == true' -- items list
run ada 0 '.total == 3 and (.items | length) == 1' -- items list --limit 1 --offset 1
run ada 0 '.total == 1 and .items[0].answer == "The newton"' -- items search unit force
run ada 0 '.total == 3 and (.items | length) == 3' -- items list --due
run ada 0 '.item.question == "What does velocity add to speed?" and .item.answer == "Direction" and .reviews.total == 0 and (.related | length) == 1 and .item.ref == ("scry#" + (.item.id|tostring)) and (.item.created_by|length) > 0 and (.item.created_at|length) > 0' -- items get "scry#$velocity"
run ada 0 '(.ideas | length) == 2 and .ideas[0].title == "Physics" and .ideas[0].items == 2' -- ideas
physics=$(field '.ideas[0].id')
run ada 0 '.idea.title == "Physics" and (.items | length) == 2' -- ideas get "$physics"

say "== due: the waiting card and the queue, never an answer"
run ada 0 '.session.total == 3 and .due_today == 3 and (.queue | length) == 3 and (.current.question | length) > 0 and ([.. | objects | has("answer")] | any | not)' -- due
first=$(field '.current.id')
second=$(field '.queue[1].id')
third=$(field '.queue[2].id')
check "the due queue holds none of the answers" bash -c "! printf '%s' '$out' | grep -qE 'Direction|The newton|Marcus Aurelius'"

say "== review: only the waiting card; verdict, reason, correct answer, next card"
run ada 5 ".exit == 5 and .status == 409 and .current.id == $first" -- review "$second" --answer "out of turn"
run ada 0 ".review.verdict == \"almost\" and (.review.reason | length) > 0 and (.expected | length) > 0 and .review.explainable == true and .schedule.reps == 1 and .next.id == $second and .session.reviewed == 1" -- review "$first" --answer "my best attempt"
review=$(field '.review.id')
say "== a retry after a lost response: exit 0 with the judgment already made, never judged twice"
run ada 0 ".already_reviewed == true and .review.id == $review and .review.verdict == \"almost\" and .next.id == $second and .session.reviewed == 1" -- review "$first" --answer "my best attempt"
run ada 0 ".reviews.total == 1 and (.history | length) == 1" -- items get "$first"

say "== explain (Ask Why?)"
run ada 0 ".review_id == $review and (.text | length) > 0 and .fallback == false" -- explain "$review"
run ada 0 '(.text | length) > 0' -- explain --item "$first"
run ada 4 '.exit == 4 and .status == 404' -- explain 987654

say "== the rest of the session"
run ada 0 ".review.verdict == \"correct\" and .next.id == $third" -- review "$second" --answer "second answer"
run ada 0 '.review.verdict == "incorrect" and .next == null and .session.done == true and .session.reviewed == 3 and .due_today == 0' -- review "$third" --answer ""
last=$(field '.review.id')
say "== the same retry on the LAST due card, after its answer ended the session (was 409 / exit 5)"
run ada 0 ".already_reviewed == true and .review.id == $last and .review.verdict == \"incorrect\" and .next == null and .session.done == true and .session.reviewed == 3" -- review "$third" --answer ""
run ada 0 ".already_reviewed == true and .review.id == $last and .next == null" -- review "$third" --answer ""
run ada 0 ".reviews.total == 1 and (.history | length) == 1 and .history[0].id == $last" -- items get "$third"
run ada 0 '.session == null and .current == null and (.message | length) > 0' -- due
run ada 0 '.reviews.all.total == 3 and .reviews.all.correct == 1 and .reviews.all.almost == 1 and .reviews.all.incorrect == 1 and .new_cards.presented_today == 3' -- stats
run ada 0 ".reviews.total == 1 and (.history | length) == 1 and .history[0].id == $review and .item.schedule.new == false" -- items get "$first"

say "== edit, snooze, delete, restore"
run ada 0 '.saved == true and .item.answer == "Its direction of travel" and .item.idea == "Kinematics"' -- items edit "scry#$velocity" --answer "Its direction of travel" --idea "Kinematics"
run ada 5 '.exit == 5 and .status == 422 and .field == "question"' -- items edit "$velocity" --question " "
check "the browser shows the agent's edit (same library, two surfaces)" bash -c "curl -s -b '$work/ada.jar' '$SCRY_URL/library/items/$velocity' | grep -q 'Its direction of travel'"
run ada 0 '.snoozed == true and .item.schedule.due == "due tomorrow"' -- items snooze "$velocity"
run ada 0 '.removed == true and .restorable_days == 30' -- items delete "$velocity"
run ada 4 '.exit == 4 and .status == 404' -- items get "$velocity"
run ada 0 ".total == 2 and ([.items[].id] | index($velocity) | not)" -- items list
run ada 0 "(.removed | length) == 1 and .removed[0].kind == \"card\" and .removed[0].id == $velocity" -- removed
run ada 0 '.restored == true' -- items restore "$velocity"
run ada 0 '.item.answer == "Its direction of travel"' -- items get "$velocity"

say "== two learners: each token works only in its own library"
run bob 0 '.added == 1' -- items add --question "What is zymurgy the study of?" --answer "Fermentation" --idea "Zymurgy"
zymurgy=$(field '.ids[0]')
run bob 0 '.learner.email == "bob@example.com" and .library.items == 1' -- stats
run bob 0 '.total == 1 and .items[0].answer == "Fermentation"' -- items list
run ada 4 '.exit == 4 and .status == 404' -- items get "scry#$zymurgy"
run ada 4 '.exit == 4 and .status == 404' -- items edit "$zymurgy" --answer "Ada was here"
run ada 4 '.exit == 4 and .status == 404' -- items delete "$zymurgy"
run ada 4 '.exit == 4 and .status == 404' -- items snooze "$zymurgy"
run ada 4 '.exit == 4 and .status == 404' -- review "$zymurgy" --answer "Fermentation"
run ada 4 '.exit == 4 and .status == 404' -- again "$zymurgy" --answer "Fermentation"
run ada 4 '.exit == 4 and .status == 404' -- explain --item "$zymurgy"
run ada 0 '.total == 0' -- items search zymurgy
run ada 0 '.total == 3 and ([.items[].answer] | index("Fermentation") | not)' -- items list
run bob 4 '.exit == 4 and .status == 404' -- items get "$velocity"
run bob 4 '.exit == 4 and .status == 404' -- explain "$review"
run bob 0 '.total == 0' -- items search velocity
run bob 0 '.item.answer == "Fermentation" and (.history | length) == 0 and .item.schedule.new == true' -- items get "$zymurgy"

say "== Again: an exact text tried again as practice, the Study screen's own Again"
run ada 0 '.added == 1' -- items add --question "Recite the Delphic maxim" --answer "Know thyself" --idea "Mottos" --exact
motto=$(field '.ids[0]')
run ada 0 ".current.id == $motto and .current.exact == true and .session.total == 1 and .again == null" -- due
run ada 5 ".exit == 5 and .status == 409 and .current.id == $motto" -- again "$motto" --answer "Know thyself"
run ada 0 ".review.verdict == \"incorrect\" and .review.judged_by == \"exact\" and (.diff | length) > 0 and .again.item_id == $motto and .next == null and .schedule.reps == 1" -- review "$motto" --answer "Know yourself"
scored=$(field '.review.id')
due_at=$(field '.schedule.due_at')
check "the browser shows that judgment with its Again button (same session, two surfaces)" bash -c "curl -s -b '$work/ada.jar' '$SCRY_URL/study?on=1' | grep -q 'data-again'"
run ada 0 ".already_reviewed == true and .review.id == $scored and .again.item_id == $motto" -- review "$motto" --answer "Know yourself"
run ada 0 ".review.practice == true and .review.verdict == \"correct\" and .review.judged_by == \"exact\" and .review.id != $scored and .schedule.due_at == \"$due_at\" and .schedule.reps == 1 and .again.item_id == $motto" -- again "$motto" --answer "know thyself"
check "the browser shows the agent's practice attempt: 'Practice attempt: the schedule did not move.'" bash -c "curl -s -b '$work/ada.jar' '$SCRY_URL/study?on=1' | grep -q 'Practice attempt: the schedule did not move.'"
run ada 0 '.review.practice == true and .review.verdict == "incorrect" and .review.answer == "Know" and (.diff | length) > 0' -- again "$motto" --answer-file - <<<"Know"
run ada 0 ".reviews.total == 1 and .reviews.incorrect == 1 and .reviews.practice == 2 and (.history | length) == 3 and .history[0].practice == true and .history[2].id == $scored and .item.schedule.due_at == \"$due_at\" and .item.schedule.reps == 1" -- items get "$motto"
run ada 5 '.exit == 5 and .status == 422 and (.error | test("exact text"))' -- again "$second" --answer "x"
run ada 2 '.exit == 2' -- again "$motto"
run ada 0 '.session == null and .current == null and .again == null' -- due
run ada 5 '.exit == 5 and .status == 409 and .current == null' -- again "$motto" --answer "Know thyself"
run ada 0 ".already_reviewed == true and .review.id == $scored and .review.practice == null and .session.done == true" -- review "$motto" --answer "Know yourself"
run ada 0 ".reviews.total == 1 and .reviews.practice == 2 and (.history | length) == 3" -- items get "$motto"

say "== malformed JSON never changes a card: bytes after the JSON value are 400"
(umask 077 && printf 'Authorization: Bearer %s\n' "$(cat "$work/ada.token")" >"$work/ada.header")
raw() { # raw METHOD PATH BODY → the HTTP status (the token goes in a header file, never on a command line)
  curl -s -o "$work/raw.out" -w '%{http_code}' -X "$1" -H @"$work/ada.header" -H 'Content-Type: application/json' --data-binary "$3" "$SCRY_URL$2"
}
is() { # is WANT METHOD PATH BODY
  [ "$(raw "$2" "$3" "$4")" = "$1" ]
}
run ada 0 '.item.answer == "Its direction of travel" and .item.question == "What does velocity add to speed?" and .item.exact == false' -- items get "$velocity"
check 'PATCH {"answer":"Smuggled"} trailing → 400' is 400 PATCH "/api/v1/items/$velocity" '{"answer":"Smuggled"} trailing'
check 'PATCH {"answer":"Smuggled"}{"exact":true} → 400' is 400 PATCH "/api/v1/items/$velocity" '{"answer":"Smuggled"}{"exact":true}'
check 'PATCH {"answer":"Smuggled"}] → 400' is 400 PATCH "/api/v1/items/$velocity" '{"answer":"Smuggled"}]'
check 'PATCH {"question":"Smuggled?"}, → 400' is 400 PATCH "/api/v1/items/$velocity" '{"question":"Smuggled?"},'
run ada 0 '.item.answer == "Its direction of travel" and .item.question == "What does velocity add to speed?" and .item.exact == false' -- items get "$velocity"
check 'PATCH with only white space after the value → 200' is 200 PATCH "/api/v1/items/$velocity" '{"answer":"Its direction of travel"}
   '
check 'POST /api/v1/items with bytes after the value → 400' is 400 POST /api/v1/items '{"items":[{"question":"Smuggled?","answer":"No","idea":"Physics"}]} x'
check 'POST /api/v1/reviews with bytes after the value → 400' is 400 POST /api/v1/reviews "{\"item_id\":$motto,\"answer\":\"x\"} x"
check 'POST /api/v1/items/ID/again with bytes after the value → 400' is 400 POST "/api/v1/items/$motto/again" '{"answer":"Know thyself"} x'
run ada 0 '.total == 0' -- items search Smuggled
run ada 0 '.library.items == 4 and .reviews.all.total == 4 and .reviews.all.practice == 2' -- stats

say "== an answer out of order is refused before anything moves: the exact text's Again stays up"
run bob 0 '.snoozed == true' -- items snooze "$zymurgy"
printf '%s' '[{"question":"Recite the first maxim","answer":"Know thyself","idea":"Maxims","exact":true},{"question":"Recite the second maxim","answer":"Nothing in excess","idea":"Maxims","exact":true}]' >"$work/maxims.json"
run bob 0 '.added == 2' -- items add --file "$work/maxims.json"
m1=$(field '.ids[0]')
m2=$(field '.ids[1]')
run bob 0 ".current.id == $m1 and .session.total == 2" -- due
run bob 0 ".review.verdict == \"incorrect\" and .again.item_id == $m1 and .next.id == $m2" -- review "$m1" --answer "Know yourself"
held=$(field '.review.id')
run bob 0 '.added == 1' -- items add --question "What is the SI unit of force?" --answer "The newton" --idea "Physics"
outside=$(field '.ids[0]')
run bob 5 ".exit == 5 and .status == 409 and .current.id == $m2 and .again.item_id == $m1" -- review "$outside" --answer "The newton"
run bob 0 ".again.item_id == $m1 and .again.review_id == $held and .pending_review_id == $held and .current.id == $m2" -- due
run bob 0 '.reviews.total == 0 and (.history | length) == 0' -- items get "$outside"
run bob 0 ".review.practice == true and .review.verdict == \"correct\" and .again.item_id == $m1" -- again "$m1" --answer "Know thyself"
run bob 0 ".review.verdict == \"correct\" and .again.item_id == $m2 and .next == null" -- review "$m2" --answer "Nothing in excess"

say "== Again needs an answer: null, {\"answer\":null} and {} are 400; {\"answer\":\"\"} is a blank attempt"
(umask 077 && printf 'Authorization: Bearer %s\n' "$(cat "$work/bob.token")" >"$work/bob.header")
bobis() { # bobis WANT BODY: POST /api/v1/items/$m2/again as bob
  [ "$(curl -s -o "$work/raw.out" -w '%{http_code}' -X POST -H @"$work/bob.header" -H 'Content-Type: application/json' --data-binary "$2" "$SCRY_URL/api/v1/items/$m2/again")" = "$1" ]
}
check 'POST again null → 400' bobis 400 'null'
check 'POST again {"answer":null} → 400' bobis 400 '{"answer":null}'
check 'POST again {} → 400' bobis 400 '{}'
run bob 0 ".reviews.total == 1 and .reviews.practice == 0 and (.history | length) == 1" -- items get "$m2"
check 'POST again {"answer":""} → 201, a blank practice attempt' bobis 201 '{"answer":""}'
check 'that attempt is practice, judged incorrect, its answer blank' jq -e '.review.practice == true and .review.verdict == "incorrect" and .review.answer == ""' "$work/raw.out"
run bob 0 ".reviews.total == 1 and .reviews.practice == 1 and (.history | length) == 2" -- items get "$m2"

say "== a retried scored answer while the browser's Again is open on the session's last card: the judgment again, nothing moves"
check "cy@example.com signed up; token saved to a 0600 file (not shown)" signup cy@example.com cy
run cy 0 '.added == 1' -- items add --question "Recite the Delphic maxim" --answer "Know thyself" --idea "Mottos" --exact
sole=$(field '.ids[0]')
run cy 0 ".current.id == $sole and .session.total == 1" -- due
cy_session=$(field '.session.id')
run cy 0 ".review.verdict == \"incorrect\" and .review.judged_by == \"exact\" and .again.item_id == $sole and .next == null" -- review "$sole" --answer "Know yourself"
cy_scored=$(field '.review.id')
cy_again() { # Again, pressed in cy's browser on the judgment that is up
  local csrf
  csrf=$(curl -s -b "$work/cy.jar" "$SCRY_URL/study?on=1" | grep -A2 'data-next-form' | grep -o 'name="csrf" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//')
  [ -n "$csrf" ] && curl -s -b "$work/cy.jar" -c "$work/cy.jar" -o /dev/null -L --data-urlencode "csrf=$csrf" --data-urlencode "again=1" "$SCRY_URL/study/next"
}
check "the browser presses Again on that judgment" cy_again
run cy 0 ".again.item_id == $sole and .again.retrying == true and .session.id == $cy_session and .current.id == $sole" -- due
run cy 0 '.added == 1' -- items add --question "What is the SI unit of force?" --answer "The newton" --idea "Physics"
cy_fresh=$(field '.ids[0]')
run cy 0 ".already_reviewed == true and .review.id == $cy_scored and .review.practice == null and .review.answer == \"Know yourself\" and .again.item_id == $sole and .again.retrying == true and .session.id == $cy_session" -- review "$sole" --answer "Know yourself"
run cy 0 ".again.item_id == $sole and .again.retrying == true and .session.id == $cy_session" -- due
run cy 0 '.reviews.total == 0 and (.history | length) == 0' -- items get "$cy_fresh"
run cy 0 ".reviews.total == 1 and .reviews.practice == 0 and (.history | length) == 1" -- items get "$sole"
run cy 0 ".review.practice == true and .review.verdict == \"correct\" and .session.id == $cy_session and .again.item_id == $sole" -- again "$sole" --answer "Know thyself"
check "the browser shows the agent's practice attempt on the same session" bash -c "curl -s -b '$work/cy.jar' '$SCRY_URL/study?on=1' | grep -q 'Practice attempt: the schedule did not move.'"
run cy 0 ".reviews.total == 1 and .reviews.practice == 1 and (.history | length) == 2" -- items get "$sole"

say "== a redirect never carries the token off policy: https → plain http (302) is refused, nothing is sent"
if command -v python3 >/dev/null && command -v openssl >/dev/null; then
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/tls.key" -out "$work/tls.crt" -days 1 -subj "/CN=127.0.0.1" \
    -addext "subjectAltName=IP:127.0.0.1" >/dev/null 2>&1
  plain_port=$((port + 1))
  tls_port=$((port + 2))
  # The plain-http listener counts requests (and whether a bearer came);
  # it never writes a header value anywhere.
  python3 -I -c '
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        with open(sys.argv[2], "a") as f:
            f.write("GET %s bearer=%s\n" % (self.path, "yes" if self.headers.get("Authorization") else "no"))
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b"{\"ideas\":[]}")
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()' "$plain_port" "$work/plain.hits" >/dev/null 2>&1 &
  plain_pid=$!
  # The https server SCRY_URL names: 302 to the plain-http listener.
  python3 -I -c '
import http.server, ssl, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        with open(sys.argv[5], "a") as f:
            f.write("GET %s bearer=%s\n" % (self.path, "yes" if self.headers.get("Authorization") else "no"))
        self.send_response(302); self.send_header("Location", "http://127.0.0.1:%s%s" % (sys.argv[2], self.path)); self.end_headers()
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H)
c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(sys.argv[3], sys.argv[4])
s.socket = c.wrap_socket(s.socket, server_side=True)
s.serve_forever()' "$tls_port" "$plain_port" "$work/tls.crt" "$work/tls.key" "$work/tls.hits" >/dev/null 2>&1 &
  tls_pid=$!
  sleep 1
  : >"$work/plain.hits"
  for allow in "" 1; do
    SSL_CERT_FILE="$work/tls.crt" SCRY_ALLOW_HTTP="$allow" SCRY_URL="https://127.0.0.1:$tls_port" \
      run ada 2 '.exit == 2 and (.error | test("refusing to follow a redirect from https://127.0.0.1:[0-9]+ to http://127.0.0.1:[0-9]+"))' -- ideas
  done
  check "the https server was asked twice, with the bearer, over TLS" bash -c "[ \$(grep -c 'bearer=yes' '$work/tls.hits') -eq 2 ]"
  check "the plain-http listener got no request at all: the bearer never crossed in the clear" bash -c "[ ! -s '$work/plain.hits' ]"
  kill "$plain_pid" "$tls_pid" 2>/dev/null
  wait "$plain_pid" "$tls_pid" 2>/dev/null

  say "== hop by hop: plain http → https port A (an upgrade, allowed) → https port B on the same host is refused before B gets anything"
  up_port=$((port + 3))
  a_port=$((port + 4))
  b_port=$((port + 5))
  # One listener: it records each request (and whether a bearer came, never
  # its value); with a Location prefix it answers 302 there, else 200.
  hop='
import http.server, ssl, sys
port, location, hits = int(sys.argv[1]), sys.argv[2], sys.argv[3]
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        with open(hits, "a") as f:
            f.write("GET %s bearer=%s\n" % (self.path, "yes" if self.headers.get("Authorization") else "no"))
        if location != "-":
            self.send_response(302); self.send_header("Location", location + self.path); self.end_headers()
        else:
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b"{\"ideas\":[]}")
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", port), H)
if len(sys.argv) > 4:
    c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(sys.argv[4], sys.argv[5])
    s.socket = c.wrap_socket(s.socket, server_side=True)
s.serve_forever()'
  : >"$work/up.hits"
  : >"$work/a.hits"
  : >"$work/b.hits"
  python3 -I -c "$hop" "$up_port" "https://127.0.0.1:$a_port" "$work/up.hits" >/dev/null 2>&1 &
  up_pid=$!
  python3 -I -c "$hop" "$a_port" "https://127.0.0.1:$b_port" "$work/a.hits" "$work/tls.crt" "$work/tls.key" >/dev/null 2>&1 &
  a_pid=$!
  python3 -I -c "$hop" "$b_port" "-" "$work/b.hits" "$work/tls.crt" "$work/tls.key" >/dev/null 2>&1 &
  b_pid=$!
  sleep 1
  for allow in "" 1; do
    SSL_CERT_FILE="$work/tls.crt" SCRY_ALLOW_HTTP="$allow" SCRY_URL="http://127.0.0.1:$up_port" \
      run ada 2 ".exit == 2 and (.error | test(\"refusing to follow a redirect from https://127.0.0.1:$a_port to https://127.0.0.1:$b_port\"))" -- ideas
  done
  check "the plain-http listener was asked twice (SCRY_URL itself, on this machine)" bash -c "[ \$(wc -l <'$work/up.hits') -eq 2 ]"
  check "https port A was asked twice: the http → https upgrade on the same host is followed" bash -c "[ \$(grep -c 'bearer=yes' '$work/a.hits') -eq 2 ]"
  check "https port B got no request at all: the bearer never reached another origin" bash -c "[ ! -s '$work/b.hits' ]"
  # The same chain without its last hop is followed, token and all.
  kill "$a_pid" 2>/dev/null
  wait "$a_pid" 2>/dev/null
  python3 -I -c "$hop" "$a_port" "-" "$work/a.hits" "$work/tls.crt" "$work/tls.key" >/dev/null 2>&1 &
  a_pid=$!
  sleep 1
  SSL_CERT_FILE="$work/tls.crt" SCRY_URL="http://127.0.0.1:$up_port" run ada 0 '.ideas == []' -- ideas
  kill "$up_pid" "$a_pid" "$b_pid" 2>/dev/null
  wait "$up_pid" "$a_pid" "$b_pid" 2>/dev/null
else
  say "SKIP python3 or openssl missing: the redirect check runs in go test (TestAX2_CLI_RedirectsNeverCarryTheTokenOffPolicy)"
fi

say "== no null in a body: POST /api/v1/reviews with null, {\"answer\":null}, no answer or no item_id is 400 and changes nothing; {\"answer\":\"\"} is a blank attempt"
check "dee@example.com signed up; token saved to a 0600 file (not shown)" signup dee@example.com dee
(umask 077 && printf 'Authorization: Bearer %s\n' "$(cat "$work/dee.token")" >"$work/dee.header")
deeis() { # deeis WANT METHOD PATH BODY: a raw request as dee; the body answered is in raw.out
  [ "$(curl -s -o "$work/raw.out" -w '%{http_code}' -X "$2" -H @"$work/dee.header" -H 'Content-Type: application/json' --data-binary "$4" "$SCRY_URL$3")" = "$1" ]
}
run dee 0 '.added == 2' -- items add --file "$work/cards.json"
run dee 0 '.session.total == 2 and .session.reviewed == 0 and .current.new == true' -- due
waiting=$(field '.current.id')
dee_session=$(field '.session.id')
run dee 0 '.reviews.total == 0 and (.history | length) == 0 and .item.schedule.new == true and .item.schedule.reps == 0' -- items get "$waiting"
dee_card=$(printf '%s' "$out" | jq -cS '.item')
for body in 'null' ' null ' '[]' '"x"' "{\"item_id\":$waiting,\"answer\":null}" "{\"item_id\":$waiting}" "{\"answer\":null,\"item_id\":$waiting}" '{"answer":"The newton"}' '{"item_id":null,"answer":"The newton"}' '{}'; do
  check "POST /api/v1/reviews $body → 400" deeis 400 POST /api/v1/reviews "$body"
done
check 'the 400 for {"answer":null} says null is not a value' bash -c "jq -e '.error | test(\"null is not a value\")' >/dev/null < <(curl -s -X POST -H @'$work/dee.header' --data-binary '{\"item_id\":$waiting,\"answer\":null}' '$SCRY_URL/api/v1/reviews')"
run dee 0 ".reviews.total == 0 and (.history | length) == 0 and .item.schedule.new == true and .item.schedule.reps == 0" -- items get "$waiting"
check "the waiting card is byte for byte unchanged (question, answer, schedule)" bash -c "[ '$(printf '%s' "$out" | jq -cS '.item')' = '$dee_card' ]"
run dee 0 ".current.id == $waiting and .session.id == $dee_session and .session.reviewed == 0 and .pending_review_id == null" -- due
run dee 0 '.reviews.all.total == 0 and .session.reviewed == 0' -- stats
check "POST /api/v1/reviews {\"item_id\":$waiting,\"answer\":\"\"} → 201, a blank attempt" deeis 201 POST /api/v1/reviews "{\"item_id\":$waiting,\"answer\":\"\"}"
check "that answer is scored: judged, its answer blank, not practice, the schedule moved once" jq -e '.review.answer == "" and (.review.verdict | length) > 0 and .review.practice == null and .schedule.reps == 1 and .session.reviewed == 1' "$work/raw.out"
run dee 0 ".reviews.total == 1 and (.history | length) == 1 and .item.schedule.reps == 1" -- items get "$waiting"

say "== no null in any other body: PATCH and POST /api/v1/items refuse it (400) and change nothing"
run dee 0 '.item.answer == "The newton"' -- items get "$waiting"
dee_card=$(printf '%s' "$out" | jq -cS '.item')
for body in 'null' '{"question":null}' '{"answer":null}' '{"idea":null}' '{"exact":null}' '{"answer":null,"question":"What is a newton?"}'; do
  check "PATCH /api/v1/items/$waiting $body → 400" deeis 400 PATCH "/api/v1/items/$waiting" "$body"
done
run dee 0 '.item.answer == "The newton"' -- items get "$waiting"
check "the card is byte for byte unchanged after the refused PATCHes" bash -c "[ '$(printf '%s' "$out" | jq -cS '.item')' = '$dee_card' ]"
for body in 'null' '{"items":null}' '{"items":[null]}' '{"items":[{"question":null,"answer":"A","idea":"I"}]}' '{"items":[{"question":"Q?","answer":"A","idea":"I","summary":null}]}'; do
  check "POST /api/v1/items $body → 400" deeis 400 POST /api/v1/items "$body"
done
run dee 0 '.library.items == 2' -- stats

say "== the token is never printed or logged"
check "no learner's token appears in this transcript" bash -c "! grep -qF -f '$work/ada.token' '$log' && ! grep -qF -f '$work/bob.token' '$log' && ! grep -qF -f '$work/dee.token' '$log'"
check "no learner's token appears in the server's log" bash -c "! grep -qF -f '$work/ada.token' '$work/server.log' && ! grep -qF -f '$work/bob.token' '$work/server.log' && ! grep -qF -f '$work/dee.token' '$work/server.log'"
check "the server logged the API requests with their learner, by id" grep -q '"path":"/api/v1/reviews","status":201' "$work/server.log"

say ""
say "$pass checks passed, $fail failed"
[ "$fail" -eq 0 ]
