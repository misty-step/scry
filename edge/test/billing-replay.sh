#!/usr/bin/env bash
# Replay the plan lifecycle under Stripe retries with a planted fault (every
# sync grants a fresh allowance) and with the real handler. Never patches
# the working copy.
set -euo pipefail
out=${1:?provide an empty evidence directory}
mkdir -p "$out"
out=$(realpath "$out")
test ! -e "$out/fail.json"
cd "$(dirname "$0")/.."
root=$(mktemp -d)
work="$root/edge"
mkdir "$work"
ln -s "$(realpath ../internal)" "$root/internal"
trap 'rm -rf "$root"' EXIT
cp -R src test migration package.json "$work"
ln -s "$(realpath node_modules)" "$work/node_modules"
export WRANGLER_SEND_METRICS=false
sed -i 's/const fresh = `(subscription_ref<>?3 OR/const fresh = `(1 OR/' "$work/src/stripe.ts"
grep -q 'const fresh = `(1 OR' "$work/src/stripe.ts"
if STRIPE_HISTORY="$out/fail.json" node --test --test-name-pattern=lifecycle \
  "$work/test/billing.test.mts" >"$out/fail.log" 2>&1; then
  echo 'Planted allowance fault survived' >&2
  exit 1
fi
grep -q '"passed": false' "$out/fail.json"
STRIPE_HISTORY="$out/pass.json" node --test --test-name-pattern=lifecycle \
  test/billing.test.mts | tee "$out/pass.log"
grep -q '"passed": true' "$out/pass.json"
