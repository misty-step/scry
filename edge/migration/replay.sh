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
root=$(mktemp -d)
work="$root/edge"
ln -s "$(realpath ../../internal)" "$root/internal"
trap 'rm -rf "$root"' EXIT
mkdir -p "$work/migration" "$work/src"
cp ../auth.sql "$work"
cp ../src/images.ts "$work/src"
cp ./*.mts fence.py schema.sql live.sql local.json "$work/migration"
ln -s "$(realpath ../node_modules)" "$work/node_modules"
unset CLOUDFLARE_API_TOKEN
export WRANGLER_SEND_METRICS=false
sed -i 's/expected.sha256 === observed.sha256/true/' "$work/migration/migrate.mts"
if MIGRATION_HISTORY="$out/fail.json" MIGRATION_VARIANT=counts-only \
  node --test "$work/migration/migrate.test.mts" >"$out/fail.log" 2>&1; then
  echo 'Broken verifier survived' >&2
  exit 1
fi
grep -q 'changed one token scope; same count' "$out/fail.json"
grep -q '"corruptionDetected": false' "$out/fail.json"
MIGRATION_HISTORY="$out/pass.json" MIGRATION_PROOF="$out/checksums.json" \
  node --test migrate.test.mts | tee "$out/pass.log"

# Corrupt an object without changing its size. Plant a reader that trusts the
# key alone; it must not survive the backup replacement check.
mkdir "$work/test"
cp ../src/*.ts "$work/src"
cp ../test/image-import.test.mts "$work/test"
sed -i 's/if (digest(bytes) !== hash)/if (false)/' "$work/src/images.ts"
if IMAGE_HISTORY="$out/images-fail.json" MIGRATION_VARIANT=trust-key \
  node --test "$work/test/image-import.test.mts" >"$out/images-fail.log" 2>&1; then
  echo 'Broken object reader survived' >&2
  exit 1
fi
grep -q 'changed object without changing size' "$out/images-fail.json"
grep -q '"passed": false' "$out/images-fail.json"
IMAGE_HISTORY="$out/images-pass.json" \
  node --test ../test/image-import.test.mts | tee "$out/images-pass.log"

# A D1-only rollback comparator misses new Better Auth users.
cp migrate.mts "$work/migration"
cp ../src/images.ts "$work/src"
sed -i 's/if (obj.type === "table")/if (false)/' "$work/migration/migrate.mts"
if WINDOW_HISTORY="$out/window-fail.json" MIGRATION_VARIANT=ignore-identity \
  node --test "$work/migration/window.test.mts" >"$out/window-fail.log" 2>&1; then
  echo 'Broken rollback verifier survived' >&2
  exit 1
fi
grep -q 'new Better Auth account' "$out/window-fail.json"
grep -q '"passed": false' "$out/window-fail.json"
WINDOW_HISTORY="$out/window-pass.json" \
  node --test window.test.mts | tee "$out/window-pass.log"
