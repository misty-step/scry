#!/usr/bin/env bash
# Replay the same interrupted import with a deliberately broken verifier
# and with the production verifier. Never patch the working copy.
set -euo pipefail
out=${1:?provide an empty evidence directory}
mkdir -p "$out"
out=$(realpath "$out")
test ! -e "$out/fail.json"
test ! -e "$out/pass.json"
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp ./*.mts schema.sql local.json "$work"
ln -s "$(realpath ../node_modules)" "$work/node_modules"
unset CLOUDFLARE_API_TOKEN
export WRANGLER_SEND_METRICS=false
sed -i 's/expected.sha256 === observed.sha256/true/' "$work/migrate.mts"
if MIGRATION_HISTORY="$out/fail.json" MIGRATION_VARIANT=counts-only \
  node --test "$work/migrate.test.mts" >"$out/fail.log" 2>&1; then
  echo 'Broken verifier survived' >&2
  exit 1
fi
grep -q 'changed one token scope; same count' "$out/fail.json"
grep -q '"corruptionDetected": false' "$out/fail.json"
MIGRATION_HISTORY="$out/pass.json" MIGRATION_PROOF="$out/checksums.json" \
  node --test migrate.test.mts | tee "$out/pass.log"
