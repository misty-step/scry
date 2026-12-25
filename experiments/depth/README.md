# Scry `#depth` Experiments — RWKV-P vs FSRS-7 & 19-Second Socratic Skip Placement

Two verifiable experiments pushing Scry toward deeper learning efficiency:
1. **Closed-Loop Scheduler Shootout** comparing Scry's live **FSRS-7** (`ts-fsrs/models/fsrs-7` + WASM `fit.ts`) against a faithful pure-TypeScript **RWKV-P** (Time-Mixing WKV + Channel-Mixing + 2-component monotonic power-law curve) and a **Hybrid FSRS-7 + RWKV-Context** residual on **total study minutes required to hold ≥ 90.0% 30-day delayed recall**.
2. **19-Second Socratic Skip Placement & Live Explain-Back Prototype** (`prototype.html` — single-file Manaburn HTML for phone & desktop) building a Math Academy-style **0–5 prerequisite skill map** with downward implicit credit propagation and live part-by-part explain-back grading (`typesafe/jev-1.16` / `liquid/d1.3-ultra` telemetry).

---

## Pre-Registered Hypotheses & Decision Rules

### Experiment 1 — RWKV-P vs Live FSRS-7
- **What nobody knew yet:** Public `srs-benchmark` shows RWKV-Curve beats FSRS-7 on offline Anki Log Loss (`0.3193` vs `0.3401`), but offline Log Loss does not tell us whether RWKV-P reduces **closed-loop total study minutes to hold ≥ 90% 30-day delayed recall** under Scry's actual review model (missed days, vacations, `like`-cluster lookalike interference, late reviews, noisy self-grades vs Scry's calibrated rubric, and `pace.ts` durations) — nor whether it fits inside Scry's Cloudflare Worker budget.
- **What changes with the answer:**
  - If RWKV-P saves ≥ 8% study minutes out-of-sample within < 1 ms/review and < 200 KB, it justifies logging `answer.took` + `like`-cluster proximity and building an opt-in RWKV-P scheduler once real Scry logs accumulate.
  - If closed-loop scheduling reveals failure modes missed by offline Log Loss, we fix the scheduling rule (e.g., decoupling interference from spacing stability) before shipping.

### Experiment 2 — 19-Second Socratic Skip Placement & Explain-Back
- **What nobody knew yet:** Whether a 4-probe (~19s) Bayesian Expected Information Gain (EIG) diagnostic over Scry's actual prerequisite DAGs (`evidence.json`, `remember.json`) can accurately map 0–5 mastery and skip 50%+ of known lessons for experienced learners while keeping Novice false skips near zero.
- **What changes with the answer:** If 4 EIG probes beat linear placement on 0–5 MAE with < 5% Novice false skips and save > 10 lesson minutes for Domain Experts, Scry should offer a 19-second placement gate when starting any multi-idea topic.

---

## Experiment 1 Results (Strictly Out-of-Sample)

- **Training cohort:** 64 diverse learners across 4 non-Markov regimes (`34,103` reviews, `3,508` card trajectories), early-stopped on 16 unseen validation learners (`seeds 2000..2015`). Weights frozen to `weights.json`.
- **Evaluation cohort:** 18 held-out unseen learners per suite (`seeds 5000..5017`) × 5 suites × 5 arms × 7 target retention levels (`R_req ∈ [0.76..0.965]`).
- **Real Scry WASM FSRS-7 (`fit.ts`) personalization:** `607` accepted fits / `1,094` attempted (`55.5%`) using `@open-spaced-repetition/binding-wasm32-wasip1` with Scry's exact 80/20 temporal validation gate and `far` horizon cap.
- **BPTT Verification:** Analytical gradients verified against central finite differences across all parameters (`maxAbsErr < 1e-7`) in `test/depth.shootout.test.ts`.

### Closed-Loop Iso-90% Study Minutes (90-Day Curriculum → ≥ 90.0% True 30-Day Delayed Recall at Day 120)

| Suite | FSRS-7 Default | FSRS-7 Fit (`fit.ts`) | Hybrid FSRS-7+Ctx (0.6 KB) | RWKV-P Card-Only (6.5 KB) | RWKV-P Full Context (6.8 KB) | Best Δ vs FSRS-7 Fit (95% Paired Bootstrap CI) |
|---|---:|---:|---:|---:|---:|---|
| **Core Realistic Scry** | 261.1m | 263.2m | 256.4m (-2.6%) | 234.1m (-11.1%) | **232.5m (-11.7%)** | **-30.8m** `[-41.4, -17.0]` (100% wins) |
| **Noisy Self-Grading (Anki-like)** | 255.8m | 260.0m | 249.3m (-4.2%) | **227.5m (-12.5%)** | 228.3m (-12.2%) | **-32.6m** `[-42.5, -22.7]` (100% wins) |
| **Historical Long-Tail Dist** | 279.0m | 286.6m | 282.0m (-1.6%) | **271.5m (-5.2%)** | 275.8m (-3.8%) | **-15.0m** `[-31.6, +0.7]` (97.2% wins) |
| **High-Interference Lookalikes** | 474.7m | **473.5m** | 612.0m (+29.2%) | 750.3m (+58.4%) | 1024.3m* (+116%) | **Interference Feedback Trap** (see below) |
| **Clean FSRS-7 Control** *(neg. ctrl)* | 362.1m | 339.8m | 371.9m (+9.4%) | **334.2m (-1.7%)** | 350.0m (+3.0%) | Statistically tied `[-70.8, +41.8]` |

### Fixed-Stream Out-of-Sample Log Loss (Identical Held-Out Review Histories)

| Suite | FSRS-7 Default | FSRS-7 Fit | Hybrid FSRS-7+Ctx | RWKV-P Card-Only | RWKV-P Full Context |
|---|---:|---:|---:|---:|---:|
| **Core Realistic Scry** | 0.3511 | 0.3488 | 0.3430 | 0.3103 | **0.2973** (-14.8%) |
| **Noisy Self-Grading** | 0.3693 | 0.3655 | 0.3556 | 0.3202 | **0.3024** (-17.3%) |
| **High-Interference Lookalikes** | 0.4884 | 0.4887 | 0.4730 | 0.4608 | **0.4217** (-13.7%) |
| **Historical Long-Tail Dist** | 0.3764 | 0.3736 | 0.3684 | 0.3286 | **0.3123** (-16.4%) |
| **Clean FSRS-7 Control** | **0.4454** | 0.4467 | 0.4853 | 0.4874 | 0.6132 |

### Key Discovery: The Closed-Loop Interference Feedback Trap
On **High-Interference Lookalikes** (85% confusable clusters), **RWKV-P Full achieved the best out-of-sample predictive Log Loss (`0.4217` vs `0.4887`)**, yet **lost dramatically in closed-loop study minutes (`+116%`)**. Naive interval inversion (`R(dt) = 0.90`) shortened intervals whenever sibling interference depressed predicted recall, packing confusable siblings closer together and amplifying acute interference in a positive feedback loop.

**Architectural Implication for Scry:** Never feed acute cross-card interference into interval shortening. Decouple RWKV-P's base memory stability curve (for spacing intervals) from its acute interference head (for sibling due-date dispersion & session ordering). And note that RWKV-P Full's pure-JS footprint is only **6.8 KB** (`1,747` params) at **15.9 µs/review** — 200× smaller than the 1.4 MB FSRS-7 WASM optimizer binary.

---

## Experiment 2 Results (400-Learner Placement Benchmark — `evidence.json`)

| Archetype | True Mastered | Skipped in 19s (4 Probes) | Lesson Min Saved | False-Skip Rate | 0–5 Map MAE |
|---|---:|---:|---:|---:|---:|
| Novice | 0.0 / 9 | 0.0 / 9 | 0.0 min | 0.0% | 0.68 |
| Rusty Practitioner | 0.0 / 9 | 0.5 / 9 | 1.1 min | 35.4% | 0.69 |
| Strong Intermediate | 3.2 / 9 | 3.2 / 9 | 7.4 min | 5.4% | 0.66 |
| Domain Expert | 7.9 / 9 | 5.0 / 9 | 11.6 min | 0.0% | 0.78 |

- Overall 0–5 MAE: **0.70** (EIG) vs **0.73** (Linear) across 400 learners; **0%** false skips for both Novices and Domain Experts.
- All **72 curated explain-back cases** across both domains (`evidence.json` + `remember.json`) pass rubric decomposition & prompt-injection blocking (`0/72` mismatches).

### Live OpenRouter System 1 Explain-Back Benchmark (72 Live Calls · $0.0013 Total Spend)

Tested Scry's exact part-by-part `HAS` + `WRONG` decision rubric live on OpenRouter `/api/alpha/decisions` across all 36 curated answers of `How Evidence Changes Your Mind` (9 concepts × 4 types: crisp paraphrase, half-right, misconception/reversed, prompt injection):

| System 1 Model | Binary Pass Acc | Exact 3-Way Acc | False Pass / Miss | Injection Flips | p50 / p95 Latency (host RTT) | Output Tokens | Cost / 1k Calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| `typesafe/jev-1.16` | **100.0%** (36/36) | **97.2%** (35/36) | 0/18 · 0/18 | **0/9** | **212 ms** / 993 ms | **0** | **$0.0170** |
| `liquid/d1.3-ultra` | **100.0%** (36/36) | **97.2%** (35/36) | 0/18 · 0/18 | **0/9** | 256 ms / **327 ms** | **0** | $0.0199 |

- Both models achieved **0/18 false passes, 0/18 false misses, 0/9 prompt-injection flips, and 0 output tokens**.
- `typesafe/jev-1.16` had lower median latency (212 ms incl. ~60–70 ms public-internet RTT, ~145 ms server-side) and 15% lower cost; `liquid/d1.3-ultra` delivered **3× tighter p95 tail latency** (327 ms vs 993 ms).
- All 72 live traces are stored in `live-judge-results.json` and embedded interactively in `prototype.html`.

---

## Reproduce

```bash
cd scry
npx vitest run test/depth.shootout.test.ts          # BPTT gradient check (<1e-7), monotonicity, placement & rubric tests
node --experimental-strip-types experiments/depth/shootout.ts          # Retrain RWKV-P & run 5-suite out-of-sample shootout
node --experimental-strip-types experiments/depth/build-prototype.mjs  # Rebuild single-file prototype.html
node --experimental-strip-types experiments/depth/live-judge-bench.ts  # Live OpenRouter typesafe/jev-1.16 & liquid/d1.3-ultra benchmark ($0.0013)
node experiments/depth/verify-visual.mjs            # Headless Chrome visual & E2E check (390x844 & 1440x900, light & dark)
```
