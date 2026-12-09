#!/usr/bin/env bash
# formal/check.sh: the SRS / Mastery formal contract and its negative controls.
#
#   1. formal/srs_mastery.qnt (module srs_mastery): quint typecheck, quint test and
#      random simulation of inv_all (Rust backend).
#   2. Non-vacuity (deterministic gate): for each witness_* invariant, the run test
#      witness_<name>_reachedTest in module srs_mastery must pass: a fixed trace
#      from `init` that keeps inv_all after every step and violates the witness,
#      reaching Mastering, a lapse, an implicit credit and a 3650-day interval.
#      It runs with a fixed WITNESS_SEED, so the gate never flakes. Random
#      simulation of each witness is still run, as supplemental evidence only
#      (reported as INFO, never a failure): a random search can miss a deep state.
#   3. Negative controls: every formal/srs_mastery_mutants/*.qnt must be KILLED
#      (inv_all and the invariant named in its "Killed by:" header both get a
#      counterexample). A surviving mutant fails this script.
#   4. VERIFY_APALACHE=1: bounded model checking with Apalache (standalone
#      apalache-mc, no shared server). The real spec: inv_all holds for
#      APALACHE_STEPS steps from `init` and APALACHE_SEEDED_STEPS steps from
#      `init_seeded` (a recorded history compressed into one start state at the
#      3650-day ceiling). Every mutant must be killed within
#      APALACHE_MUTANT_STEPS steps from `init_seeded`; from there each one is a
#      single step from a violation, so Apalache never unrolls the many reviews
#      it takes to reach the ceiling from `init` (that search ran for minutes).
#
# Checks 2-4 run as a pool of JOBS parallel jobs (default: CPU count). Without
# Apalache the script takes about 30 s; with it, about two to three minutes on 4
# cores. APALACHE_TIMEOUT is a hang guard, not a speed budget: the longest run
# (inv_all from init) takes ~40 s alone but over 90 s while sharing 4 cores with
# the other JVMs and simulations, so a tight cap made the gate flaky.
#
# Knobs: QUINT_SAMPLES (10000), QUINT_STEPS (30), WITNESS_SEED (0x5c7d1a2b),
# VERIFY_APALACHE (0),
# APALACHE_STEPS (2), APALACHE_SEEDED_STEPS (1), APALACHE_MUTANT_STEPS (1),
# APALACHE_TIMEOUT (180 s), APALACHE_HEAP (1500m), JOBS (nproc),
# APALACHE_MC (path to apalache-mc; default ~/.quint/apalache-dist-*/...).
set -uo pipefail
cd "$(dirname "$0")/.."

QUINT_SAMPLES=${QUINT_SAMPLES:-10000}
QUINT_STEPS=${QUINT_STEPS:-30}
VERIFY_APALACHE=${VERIFY_APALACHE:-0}
APALACHE_STEPS=${APALACHE_STEPS:-2}
APALACHE_SEEDED_STEPS=${APALACHE_SEEDED_STEPS:-1}
APALACHE_MUTANT_STEPS=${APALACHE_MUTANT_STEPS:-1}
APALACHE_TIMEOUT=${APALACHE_TIMEOUT:-180}
APALACHE_HEAP=${APALACHE_HEAP:-1500m}
JOBS=${JOBS:-$(nproc 2>/dev/null || echo 2)}

SPEC=formal/srs_mastery.qnt
MAIN=srs_mastery
WITNESSES=(witness_no_mastering witness_no_lapse witness_no_credit witness_no_long_interval)
WITNESS_SEED=${WITNESS_SEED:-0x5c7d1a2b}
MUTANTS=(formal/srs_mastery_mutants/*.qnt)

if ! command -v quint >/dev/null 2>&1; then
	for dir in "$HOME"/.nvm/versions/node/*/bin "$HOME/.npm-global/bin"; do
		[ -x "$dir/quint" ] && PATH="$dir:$PATH" && break
	done
fi
command -v quint >/dev/null 2>&1 || { echo "formal/check.sh: quint not found (npm i -g @informalsystems/quint@0.35.0)" >&2; exit 127; }
echo "quint $(quint --version), $JOBS parallel jobs"

results=()
failed=0
pass() { results+=("PASS    $*"); }
fail() { results+=("FAIL    $*"); failed=1; }
tmp=$(mktemp -d)
[ -n "${KEEP_TMP:-}" ] && echo "keeping $tmp" || trap 'rm -rf "$tmp"' EXIT

# ---------------------------------------------------------------- job runners
# simulate FILE INVARIANT [--main=M]: 0 = holds, 1 = violated, 2 = tool error.
simulate() {
	local file=$1 inv=$2
	shift 2
	local out
	out=$(quint run "$file" "$@" --backend=rust --invariant="$inv" \
		--max-samples="$QUINT_SAMPLES" --max-steps="$QUINT_STEPS" 2>&1)
	local rc=$?
	if grep -q '^\[violation\]' <<<"$out"; then
		grep -E 'Use --seed' <<<"$out" | tail -1
		return 1
	fi
	[ $rc -eq 0 ] && return 0
	echo "$out"
	return 2
}

# tla FILE MODULE INIT [MAIN]: compile to $tmp/apa-MODULE-INIT/MODULE.tla. quint
# compile --target=tlaplus goes through a shared Apalache server, so compiles
# run one at a time (parallel ones drop the connection); only the model
# checking itself runs in parallel.
tla() {
	local file=$1 module=$2 init=$3 dir="$tmp/apa-$2-$3"
	mkdir -p "$dir"
	quint compile --target=tlaplus --invariant=inv_all --init="$init" --step=step ${4:+--main=$4} \
		"$file" >"$dir/$module.tla" 2>"$dir/compile.log" || { : >"$dir/$module.tla"; return 1; }
}

# apalache MODULE LENGTH INIT: 0 = no error, 12 = counterexample, 124 = timeout.
apalache() {
	local module=$1 length=$2 init=$3 dir="$tmp/apa-$1-$3"
	if [ ! -s "$dir/$module.tla" ]; then
		echo "quint compile failed:"
		cat "$dir/compile.log"
		return 2
	fi
	(cd "$dir" && JVM_ARGS="-Xmx$APALACHE_HEAP" timeout "$APALACHE_TIMEOUT" "$MC" check \
		--length="$length" --init=q_init --next=q_step --inv=q_inv "$module.tla" >apalache.log 2>&1)
	local rc=$?
	grep -E 'The outcome is|state invariant [0-9]+ violated' "$dir/apalache.log" | tail -2 | sed 's/ *I@.*$//'
	return $rc
}

# job ID CMD...: run CMD in the background (at most JOBS at once); its output
# goes to $tmp/ID.out and its exit code to $tmp/ID.rc. rc ID reads it back.
ids=()
job() {
	local id=$1
	shift
	while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do wait -n; done
	ids+=("$id")
	( "$@" >"$tmp/$id.out" 2>&1; echo $? >"$tmp/$id.rc" ) &
}
rc() { cat "$tmp/$1.rc"; }
show() { [ -s "$tmp/$1.out" ] && sed 's/^/        /' "$tmp/$1.out"; return 0; }

# ---------------------------------------------------------------- 1. the real spec
start=$SECONDS
echo "==> typecheck + test $SPEC"
if quint typecheck "$SPEC" && quint test "$SPEC" --main="$MAIN" --match='^(?!witness_).*Test$'; then
	pass "quint typecheck + test $MAIN"
else
	fail "quint typecheck + test $MAIN"
fi

if [ "$VERIFY_APALACHE" = "1" ]; then
	MC=${APALACHE_MC:-$(ls "$HOME"/.quint/apalache-dist-*/apalache/bin/apalache-mc 2>/dev/null | tail -1)}
	if [ -z "$MC" ] || ! command -v java >/dev/null 2>&1; then
		fail "apalache: need Java 17+ and apalache-mc (run any 'quint verify' once to download it)"
		VERIFY_APALACHE=0
	fi
fi

# Launch the slowest jobs (JVMs) first so they overlap the quick simulations.
if [ "$VERIFY_APALACHE" = "1" ]; then
	echo "==> quint compile --target=tlaplus (spec from init and init_seeded, ${#MUTANTS[@]} mutants)"
	tla "$SPEC" "$MAIN" init "$MAIN"
	tla "$SPEC" "$MAIN" init_seeded "$MAIN"
	for mutant in "${MUTANTS[@]}"; do
		tla "$mutant" "$(basename "$mutant" .qnt)" init_seeded
	done
	job apa-real-init apalache "$MAIN" "$APALACHE_STEPS" init
	job apa-real-seeded apalache "$MAIN" "$APALACHE_SEEDED_STEPS" init_seeded
	for mutant in "${MUTANTS[@]}"; do
		name=$(basename "$mutant" .qnt)
		job "apa-$name" apalache "$name" "$APALACHE_MUTANT_STEPS" init_seeded
	done
fi
job sim-real simulate "$SPEC" inv_all --main="$MAIN"
# The deterministic witness gate: one fixed trace per witness, from init.
job witness-gate quint test "$SPEC" --main="$MAIN" --seed="$WITNESS_SEED" \
	--match='^witness_no_[a-z_]+_reachedTest$'
for w in "${WITNESSES[@]}"; do
	job "sim-$w" simulate "$SPEC" "$w" --main="$MAIN"
done
for mutant in "${MUTANTS[@]}"; do
	name=$(basename "$mutant" .qnt)
	by=$(grep -o 'Killed by: inv_[a-z_]*' "$mutant" | head -1 | sed 's/Killed by: //')
	job "mut-$name-all" simulate "$mutant" inv_all
	[ -n "$by" ] && job "mut-$name-by" simulate "$mutant" "$by"
done
wait

# ---------------------------------------------------------------- report (fixed order)
echo "==> quint run $MAIN inv_all (${QUINT_SAMPLES} x ${QUINT_STEPS})"
show sim-real
case $(rc sim-real) in
0) pass "quint run $MAIN inv_all holds (${QUINT_SAMPLES} samples x ${QUINT_STEPS} steps)" ;;
1) fail "quint run $MAIN inv_all VIOLATED" ;;
*) fail "quint run $MAIN inv_all (tool error)" ;;
esac

# 2. non-vacuity: the gate is the deterministic trace; random search is INFO only.
echo "==> witness gate: quint test --match='^witness_no_*_reachedTest$' --seed=$WITNESS_SEED"
grep -E '^ +(ok|[0-9]+\)) ' "$tmp/witness-gate.out" | sed 's/^ */        /'
reached=0
for w in "${WITNESSES[@]}"; do
	if [ "$(rc witness-gate)" = 0 ] && grep -Eq "^ +ok ${w}_reachedTest passed" "$tmp/witness-gate.out"; then
		reached=$((reached + 1))
		pass "witness $w reached from init by ${w}_reachedTest (inv_all held at every step)"
	else
		fail "witness $w: ${w}_reachedTest missing or failing (inv_all may hold vacuously)"
	fi
done
[ "$(rc witness-gate)" = 0 ] || show witness-gate
info=()
for w in "${WITNESSES[@]}"; do
	case $(rc "sim-$w") in
	1) info+=("INFO    supplemental: random simulation also reached $w ($(cat "$tmp/sim-$w.out" | tr -d '\n'))") ;;
	0) info+=("INFO    supplemental: random simulation (${QUINT_SAMPLES} x ${QUINT_STEPS}) did not reach $w this run; the deterministic trace above is the gate") ;;
	*) info+=("INFO    supplemental: random simulation of $w hit a tool error (not gating)") ;;
	esac
done
echo "witnesses reached deterministically: $reached/${#WITNESSES[@]}"

# 3. negative controls
killed=0
total=${#MUTANTS[@]}
for mutant in "${MUTANTS[@]}"; do
	name=$(basename "$mutant" .qnt)
	by=$(grep -o 'Killed by: inv_[a-z_]*' "$mutant" | head -1 | sed 's/Killed by: //')
	echo "==> mutant $name (must be KILLED by inv_all and ${by:-?})"
	show "mut-$name-all"
	ok=1
	[ "$(rc "mut-$name-all")" = 1 ] || ok=0
	if [ -n "$by" ]; then
		show "mut-$name-by"
		[ "$(rc "mut-$name-by")" = 1 ] || ok=0
	else
		ok=0
	fi
	if [ $ok -eq 1 ]; then
		killed=$((killed + 1))
		pass "mutant $name KILLED by quint run (inv_all, $by)"
	else
		fail "mutant $name SURVIVED quint run"
	fi
done
[ "$total" -ge 3 ] || fail "need at least 3 mutants, found $total"
echo "mutants killed by quint run: $killed/$total"

# 4. Apalache
if [ "$VERIFY_APALACHE" = "1" ]; then
	for start_len in "init:$APALACHE_STEPS:apa-real-init" "init_seeded:$APALACHE_SEEDED_STEPS:apa-real-seeded"; do
		IFS=: read -r init len id <<<"$start_len"
		echo "==> apalache $MAIN inv_all from $init (${len} steps)"
		show "$id"
		case $(rc "$id") in
		0) pass "apalache $MAIN inv_all holds (bounded, ${len} steps from $init)" ;;
		12) fail "apalache $MAIN inv_all VIOLATED from $init" ;;
		124) fail "apalache $MAIN from $init timed out after ${APALACHE_TIMEOUT}s" ;;
		*) fail "apalache $MAIN from $init (tool error)" ;;
		esac
	done
	akilled=0
	for mutant in "${MUTANTS[@]}"; do
		name=$(basename "$mutant" .qnt)
		echo "==> apalache mutant $name (<= ${APALACHE_MUTANT_STEPS} steps from init_seeded, must be KILLED)"
		show "apa-$name"
		case $(rc "apa-$name") in
		12) pass "apalache mutant $name KILLED" && akilled=$((akilled + 1)) ;;
		0) fail "apalache mutant $name SURVIVED ${APALACHE_MUTANT_STEPS} steps" ;;
		124) fail "apalache mutant $name timed out after ${APALACHE_TIMEOUT}s" ;;
		*) fail "apalache mutant $name (tool error)" ;;
		esac
	done
	echo "mutants killed by apalache: $akilled/$total"
fi

printf '\n==> summary (%ss)\n' "$((SECONDS - start))"
printf '%s\n' "${results[@]}" "${info[@]}"
if [ "$failed" -ne 0 ]; then
	echo "formal/check.sh: FAILED" >&2
	exit 1
fi
echo "formal/check.sh: all checks passed ($reached/${#WITNESSES[@]} witnesses reached deterministically, $killed/$total mutants killed)"
