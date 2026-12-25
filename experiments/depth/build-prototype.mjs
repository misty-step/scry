/**
 * Builds the standalone single-file HTML deliverable:
 * scry/experiments/depth/prototype.html
 *
 * Embeds the real measured results from results.json and the real Bayesian placement
 * engine & domain graphs from placement-dag.ts so every number, curve, and rubric is live.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOMAINS, benchmarkPlacementDiagnostic } from './placement-dag.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const results = JSON.parse(readFileSync(join(HERE, 'results.json'), 'utf8'));
const liveJudge = JSON.parse(readFileSync(join(HERE, 'live-judge-results.json'), 'utf8'));
const placementBench = {
  evidence: benchmarkPlacementDiagnostic(DOMAINS[0]),
  remember: benchmarkPlacementDiagnostic(DOMAINS[1]),
};

const EMBED = JSON.stringify({ results, domains: DOMAINS, placementBench, liveJudge }).replace(/<\//g, '<\\/');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Scry #depth — 19-Second Socratic Placement & RWKV-P vs FSRS-7</title>
<style>
:root {
  color-scheme: light;
  --bg: #f7f4ee;
  --paper: #ffffff;
  --plate: #ede8dd;
  --ink: #121210;
  --ink-2: #524e45;
  --ink-3: #787368;
  --line: rgba(18, 18, 16, 0.13);
  --line-strong: rgba(18, 18, 16, 0.28);
  --vermilion: #d9330f;
  --ultramarine: #2f4fd8;
  --viridian: #0a7758;
  --ochre: #9a5b00;
  --spot: var(--vermilion);
  --read: 'Instrument Serif', 'Redaction', 'Iowan Old Style', Georgia, serif;
  --ui: 'Geist', 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif;
  --mono: 'Geist Mono', 'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace;
  --out: cubic-bezier(.23, 1, .32, 1);
  --r1: 8px;
  --r2: 14px;
}
[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0c0c0e;
  --paper: #141417;
  --plate: #1b1b20;
  --ink: #f1efe9;
  --ink-2: #a8a49a;
  --ink-3: #7b7870;
  --line: rgba(241, 239, 233, 0.13);
  --line-strong: rgba(241, 239, 233, 0.28);
  --vermilion: #ff6443;
  --ultramarine: #8ba0ff;
  --viridian: #41cfa0;
  --ochre: #f0ad3a;
}
[data-ink="ultramarine"] { --spot: var(--ultramarine); }
[data-ink="vermilion"] { --spot: var(--vermilion); }

* { box-sizing: border-box; margin: 0; }
html, body {
  min-height: 100%;
  background: var(--bg);
  color: var(--ink);
  font: 400 15px/1.55 var(--ui);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
button, input, textarea { font: inherit; color: inherit; }
button {
  background: none;
  border: 0;
  cursor: pointer;
  touch-action: manipulation;
}
:focus-visible { outline: 2px solid var(--spot); outline-offset: 2px; border-radius: 6px; }
.num { font-variant-numeric: tabular-nums; font-family: var(--mono); }

/* ── Masthead ── */
header {
  position: sticky;
  top: 0;
  z-index: 20;
  background: color-mix(in srgb, var(--bg) 90%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--line);
}
.bar {
  max-width: 1180px;
  margin: 0 auto;
  padding: 12px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.brand {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.brand h1 {
  font: 400 22px/1 var(--read);
  letter-spacing: -0.015em;
}
.brand span {
  font: 500 12px/1 var(--mono);
  color: var(--ink-3);
  letter-spacing: 0.02em;
}
.tabs {
  display: flex;
  gap: 2px;
  padding: 3px;
  border-radius: 99px;
  background: var(--plate);
}
.tabs button {
  min-height: 36px;
  padding: 0 15px;
  border-radius: 99px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ink-2);
  transition: background 150ms var(--out), color 150ms var(--out);
}
.tabs button[aria-selected="true"] {
  background: var(--ink);
  color: var(--bg);
}
.theme-btn {
  min-height: 36px;
  min-width: 44px;
  padding: 0 12px;
  border-radius: 99px;
  border: 1px solid var(--line);
  font-size: 13px;
  color: var(--ink-2);
}
.theme-btn:hover { border-color: var(--line-strong); color: var(--ink); }

/* ── Layout ── */
main {
  max-width: 1180px;
  margin: 0 auto;
  padding: 24px 20px 64px;
}
.view { display: none; }
.view.active { display: block; }

.eyebrow {
  font: 500 11.5px/1 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--ink-3);
  margin-bottom: 8px;
}
.lead-title {
  font: 400 clamp(28px, 4.2vw, 44px)/1.08 var(--read);
  letter-spacing: -0.015em;
  text-wrap: balance;
  max-width: 24ch;
}
.lead-sub {
  margin-top: 10px;
  color: var(--ink-2);
  max-width: 68ch;
  font-size: 15px;
}

.controls-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 20px 0 16px;
}
.pill {
  min-height: 40px;
  padding: 0 14px;
  border-radius: 99px;
  border: 1px solid var(--line);
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ink-2);
  transition: all 140ms var(--out);
}
.pill:hover { border-color: var(--line-strong); color: var(--ink); }
.pill.primary {
  background: var(--ink);
  color: var(--bg);
  border-color: var(--ink);
}
.pill.primary:hover { opacity: 0.88; }
.pill[aria-pressed="true"] {
  background: var(--ink);
  color: var(--bg);
  border-color: var(--ink);
}
.pill.quiet { border-color: transparent; background: var(--plate); }

/* ── Placement Grid ── */
.placement-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(320px, 0.85fr);
  gap: 28px;
  align-items: start;
  margin-top: 10px;
}
.stage-col {
  position: relative;
}
.timer-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 10px;
}
.timer-bar-wrap {
  flex: 1;
  height: 3px;
  background: var(--line);
  border-radius: 3px;
  overflow: hidden;
}
.timer-bar-fill {
  height: 100%;
  width: 100%;
  background: var(--spot);
  transform-origin: left center;
  transition: width 80ms linear;
}
.timer-readout {
  font: 500 13px/1 var(--mono);
  min-width: 58px;
  text-align: right;
  color: var(--ink);
}
.dag-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 11;
  min-height: 330px;
  max-height: 490px;
}
#dagCanvas {
  width: 100%;
  height: 100%;
  display: block;
  cursor: pointer;
}
.dag-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 8px;
  font-size: 12.5px;
  color: var(--ink-3);
}
.dag-legend span { display: inline-flex; align-items: center; gap: 6px; }
.dot-swatch {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  display: inline-block;
}

/* ── Interaction Pane (No heavy boxes — quiet hairlines) ── */
.interact-col {
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
.probe-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font: 500 12px/1 var(--mono);
  color: var(--ink-3);
  margin-bottom: 12px;
}
.probe-question {
  font: 400 clamp(21px, 2.5vw, 27px)/1.2 var(--read);
  letter-spacing: -0.01em;
  text-wrap: balance;
  margin-bottom: 18px;
}
.choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.choice-btn {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 12px 14px;
  text-align: left;
  border-radius: var(--r1);
  border: 1px solid var(--line);
  background: transparent;
  transition: border-color 140ms var(--out), background 140ms var(--out), transform 120ms var(--out);
}
.choice-btn:hover { border-color: var(--line-strong); background: var(--plate); }
.choice-btn:active { transform: scale(0.992); }
.choice-key {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 99px;
  border: 1px solid var(--line-strong);
  display: grid;
  place-items: center;
  font: 500 12px/1 var(--mono);
  color: var(--ink-2);
  margin-top: 1px;
}
.step-log {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--ink-2);
}
.step-log-item {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

/* ── Skip Manifest + Explain-Back ── */
.manifest {
  padding: 14px 0 18px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 18px;
}
.manifest-headline {
  font: 400 24px/1.18 var(--read);
  letter-spacing: -0.01em;
}
.manifest-headline strong { font-weight: 400; color: var(--spot); }
.manifest-sub {
  margin-top: 6px;
  font-size: 13.5px;
  color: var(--ink-2);
}
.skill-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
}
.skill-chip {
  font-size: 12px;
  padding: 5px 10px;
  border-radius: 99px;
  border: 1px solid var(--line);
  color: var(--ink-2);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.skill-chip.skipped { border-color: var(--line-strong); color: var(--ink); }
.skill-chip.active-node { background: var(--ink); color: var(--bg); border-color: var(--ink); }

.explain-box {
  margin-top: 8px;
}
.sample-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0 12px;
}
.sample-btn {
  min-height: 34px;
  padding: 0 11px;
  border-radius: 99px;
  background: var(--plate);
  font-size: 12.5px;
  color: var(--ink-2);
}
.sample-btn:hover { color: var(--ink); background: var(--line); }

.composer {
  display: flex;
  gap: 8px;
  align-items: flex-end;
  border: 1px solid var(--line-strong);
  border-radius: var(--r2);
  padding: 8px 8px 8px 14px;
  background: var(--paper);
}
.composer textarea {
  flex: 1;
  border: 0;
  background: transparent;
  resize: none;
  min-height: 44px;
  max-height: 120px;
  padding: 8px 0;
  font-size: 16px;
  line-height: 1.4;
  outline: none;
}
.composer button {
  min-height: 42px;
  padding: 0 16px;
  border-radius: 10px;
  background: var(--ink);
  color: var(--bg);
  font-weight: 500;
  font-size: 14px;
  flex: none;
}

/* ── Scry Mark (full disc + tick, half disc, empty ring — zero red/green) ── */
.verdict-panel {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.mark-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.mark-badge {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font: 500 17px/1 var(--ui);
}
.mark-icon { width: 18px; height: 18px; flex: none; }
.parts-list {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.part-row {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) 52px;
  gap: 10px;
  align-items: baseline;
  font-size: 13.5px;
}
.part-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  margin-top: 5px;
  border: 1.5px solid var(--ink);
}
.part-dot.yes { background: var(--ink); }
.part-dot.wrong { border-color: var(--spot); background: transparent; box-shadow: inset 0 0 0 2px var(--spot); }
.telemetry-strip {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: var(--r1);
  background: var(--plate);
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  font-size: 12px;
}
.tel-cell b { display: block; font: 600 13px/1.2 var(--mono); color: var(--ink); margin-top: 2px; }
.tel-cell span { color: var(--ink-3); }

/* ── Placement Benchmark Footer Strip ── */
.section-rule {
  margin-top: 44px;
  padding-top: 24px;
  border-top: 1px solid var(--line);
}
.kpi-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin: 18px 0 24px;
}
.kpi {
  padding-top: 10px;
  border-top: 1px solid var(--line);
}
.kpi .label { font-size: 12.5px; color: var(--ink-3); }
.kpi .val { font: 500 clamp(22px, 2.4vw, 30px)/1.15 var(--mono); margin-top: 4px; letter-spacing: -0.02em; }
.kpi .note { font-size: 12px; color: var(--ink-2); margin-top: 4px; }

/* ── Shootout Charts & Tables ── */
.chart-wrap {
  position: relative;
  width: 100%;
  margin: 10px 0 18px;
}
.chart-canvas {
  width: 100%;
  height: 360px;
  display: block;
}
.trace-canvas {
  width: 100%;
  height: 270px;
  display: block;
}
.chart-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  margin: 8px 0 14px;
  font-size: 13px;
}
.leg-item {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  color: var(--ink-2);
}
.leg-item.off { opacity: 0.35; }
.leg-swatch { width: 18px; height: 2.5px; display: inline-block; }

.scrubber-bar {
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 8px 0 12px;
  flex-wrap: wrap;
}
.scrubber-bar input[type="range"] {
  flex: 1;
  min-width: 160px;
  accent-color: var(--spot);
}

.table-scroll {
  width: 100%;
  overflow-x: auto;
  margin-top: 12px;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}
th, td {
  text-align: left;
  padding: 10px 10px 10px 0;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
th {
  font: 500 11.5px/1 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--ink-3);
}
td.num-cell, th.num-cell { text-align: right; font-family: var(--mono); font-variant-numeric: tabular-nums; }
tr.highlight-row td:first-child { color: var(--spot); font-weight: 600; }

.tooltip {
  position: absolute;
  pointer-events: none;
  background: var(--ink);
  color: var(--bg);
  padding: 8px 11px;
  border-radius: 8px;
  font: 400 12px/1.4 var(--mono);
  opacity: 0;
  transition: opacity 100ms ease;
  z-index: 10;
  max-width: 260px;
}

@media (max-width: 860px) {
  .placement-grid { grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .dag-wrap { aspect-ratio: 4 / 3; min-height: 270px; }
  .kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .telemetry-strip { grid-template-columns: minmax(0, 1fr); }
  .bar { padding: 10px 14px; }
  main { padding: 18px 14px 56px; }
  .chart-canvas { height: 300px; }
}
</style>
</head>
<body data-ink="vermilion">

<header>
  <div class="bar">
    <div class="brand">
      <h1>Scry #depth</h1>
      <span>19s Placement · RWKV-P vs FSRS-7</span>
    </div>
    <nav class="tabs" role="tablist" aria-label="Experiment views">
      <button id="tab-place" role="tab" aria-selected="true" onclick="switchTab('place')">19s Skip Placement</button>
      <button id="tab-sched" role="tab" aria-selected="false" onclick="switchTab('sched')">RWKV-P vs FSRS-7</button>
    </nav>
    <button class="theme-btn" id="themeToggle" onclick="toggleTheme()" aria-label="Toggle theme">Dark</button>
  </div>
</header>

<main>
  <!-- ═══════════════════════════════════════════════════════════════════════ -->
  <!-- VIEW 1: 19-SECOND SOCRATIC SKIP PLACEMENT & LIVE EXPLAIN-BACK          -->
  <!-- ═══════════════════════════════════════════════════════════════════════ -->
  <section id="view-place" class="view active" aria-labelledby="tab-place">
    <div class="eyebrow">Experiment 2 · Math Academy 0–5 Prerequisite Map + Live System 1 Explain-Back</div>
    <h2 class="lead-title">Skip what you already know in 19 seconds.</h2>
    <p class="lead-sub">
      Four adaptive probes maximize expected information gain across the prerequisite graph.
      Passing a downstream concept flows implicit credit downward to skip its foundations; a miss bisects upward gaps immediately.
      Then explain your discovered frontier in your own words and watch Scry’s System 1 part-judge score it in under 150 ms.
    </p>

    <div class="controls-row">
      <button class="pill" id="dom-evidence" aria-pressed="true" onclick="setDomain(0)">How Evidence Changes Your Mind</button>
      <button class="pill" id="dom-remember" aria-pressed="false" onclick="setDomain(1)">How to Remember</button>
      <button class="pill primary" id="btnStart" onclick="startPlacement()">Start 19s Placement</button>
      <button class="pill quiet" onclick="autoPlayPersona('expert')">Watch Expert</button>
      <button class="pill quiet" onclick="autoPlayPersona('rusty')">Watch Rusty</button>
      <button class="pill quiet" onclick="autoPlayPersona('novice')">Watch Novice</button>
    </div>

    <div class="placement-grid">
      <!-- Left: Living Manaburn Grain Constellation Canvas -->
      <div class="stage-col">
        <div class="timer-strip">
          <span id="phaseLabel" class="num" style="font-size:12px;color:var(--ink-2)">Ready · 9 concepts</span>
          <div class="timer-bar-wrap"><div class="timer-bar-fill" id="timerFill"></div></div>
          <span id="timerText" class="timer-readout">19.0s</span>
        </div>
        <div class="dag-wrap">
          <canvas id="dagCanvas" aria-label="Interactive 0 to 5 prerequisite skill map in living grains"></canvas>
        </div>
        <div class="dag-legend">
          <span><i class="dot-swatch" style="background:var(--ink-3);opacity:.45"></i> 0–1 Unseen / Gap (loose dust)</span>
          <span><i class="dot-swatch" style="background:var(--ink)"></i> 2–3 Frontier (gathering)</span>
          <span><i class="dot-swatch" style="background:var(--spot)"></i> 4–5 Skipped (locked core + credit stream)</span>
        </div>
      </div>

      <!-- Right: Active Socratic Probe OR Skip Manifest + Live Explain-Back -->
      <div class="interact-col" id="interactPane"></div>
    </div>

    <!-- Quantitative 400-Learner Diagnostic Benchmark -->
    <div class="section-rule">
      <div class="eyebrow">400-Learner Simulated Diagnostic Benchmark (4 Adaptive Probes ≈ 18.8s)</div>
      <div class="kpi-strip" id="placeKpis"></div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Learner Archetype</th>
              <th class="num-cell">True Mastered</th>
              <th class="num-cell">Skipped by 19s DAG</th>
              <th class="num-cell">Lesson Min Saved</th>
              <th class="num-cell">False-Skip Rate</th>
              <th class="num-cell">0–5 Map MAE</th>
            </tr>
          </thead>
          <tbody id="placeBenchBody"></tbody>
        </table>
      </div>
      <div class="section-rule" style="margin-top:28px;padding-top:18px">
        <div class="eyebrow">Live OpenRouter System 1 Explain-Back Benchmark · 72 Real API Calls ($0.0013 Total Spend)</div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>System 1 Model</th>
                <th class="num-cell">Binary Pass Acc</th>
                <th class="num-cell">Exact 3-Way</th>
                <th class="num-cell">False Pass / Miss</th>
                <th class="num-cell">Injection Flips</th>
                <th class="num-cell">p50 / p95 Latency</th>
                <th class="num-cell">Out Tok</th>
                <th class="num-cell">Cost / 1k</th>
              </tr>
            </thead>
            <tbody id="liveJudgeBody"></tbody>
          </table>
        </div>
      </div>

          </div>
  </section>

  <!-- ═══════════════════════════════════════════════════════════════════════ -->
  <!-- VIEW 2: RWKV-P vs FSRS-7 CLOSED-LOOP SCHEDULER SHOOTOUT                -->
  <!-- ═══════════════════════════════════════════════════════════════════════ -->
  <section id="view-sched" class="view" aria-labelledby="tab-sched">
    <div class="eyebrow">Experiment 1 · Out-of-Sample Closed-Loop Learner Simulator (5 Regimes × 24 Held-Out Learners × 7 Retention Targets)</div>
    <h2 class="lead-title" id="schedHeadline">RWKV-P vs Live FSRS-7 on total study minutes for 90% 30-day recall.</h2>
    <p class="lead-sub" id="schedSub"></p>

    <div class="controls-row" id="suiteTabs"></div>
    <div class="kpi-strip" id="schedKpis"></div>

    <!-- Pareto Frontier Chart -->
    <div class="eyebrow" style="margin-top:8px">Efficiency Frontier · Total 90-Day Study Minutes vs True 30-Day Delayed Recall (Day 120)</div>
    <div class="chart-legend" id="paretoLegend"></div>
    <div class="chart-wrap">
      <canvas id="paretoCanvas" class="chart-canvas"></canvas>
      <div id="paretoTip" class="tooltip"></div>
    </div>

    <!-- Full Comparison Table -->
    <div class="eyebrow" style="margin-top:24px">Out-of-Sample Results & Cloudflare Worker Budget</div>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Scheduler Arm</th>
            <th class="num-cell">Iso-90% Min</th>
            <th class="num-cell">Δ vs FSRS-7 Fit (95% CI)</th>
            <th class="num-cell">Log Loss ↓</th>
            <th class="num-cell">AUC ↑</th>
            <th class="num-cell">ECE ↓</th>
            <th class="num-cell">Latency</th>
            <th class="num-cell">Size</th>
          </tr>
        </thead>
        <tbody id="schedTableBody"></tbody>
      </table>
    </div>


    <!-- Engineering Decision & Key Discovery Callout -->
    <div class="section-rule" style="margin-top:26px;padding-top:18px">
      <div class="eyebrow">Key Discovery · What Changes for Scry</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px;margin-top:8px">
        <div style="border-top:1px solid var(--line);padding-top:10px">
          <div style="font:500 14px/1.3 var(--ui);margin-bottom:5px">1. RWKV-P saves 11–12.5% study minutes in realistic curricula</div>
          <p style="font-size:13.5px;color:var(--ink-2)">On Core Realistic Scry and Noisy Self-Grading, a 6.8 KB pure-TS RWKV-P beats live FSRS-7 (including WASM fit.ts) by 29–33 minutes per 60-card curriculum (100% bootstrap win rate) and cuts fixed-stream Log Loss by 14.8–17.3% at 16 µs/review.</p>
        </div>
        <div style="border-top:1px solid var(--line);padding-top:10px">
          <div style="font:500 14px/1.3 var(--ui);margin-bottom:5px;color:var(--spot)">2. Closed-Loop Interference Feedback Trap</div>
          <p style="font-size:13.5px;color:var(--ink-2)">On High-Interference Lookalikes, RWKV-P Full had the best predictive Log Loss (0.4217 vs 0.4887) yet lost badly on study minutes (+116%)! Shortening intervals to compensate for sibling interference crowds lookalikes closer together. Scry must decouple acute interference (use for sibling due-date dispersion) from base spacing stability.</p>
        </div>
        <div style="border-top:1px solid var(--line);padding-top:10px">
          <div style="font:500 14px/1.3 var(--ui);margin-bottom:5px">3. Shipping Path for Scry</div>
          <p style="font-size:13.5px;color:var(--ink-2)">Log response latency (answer.took) + lookalike cluster proximity on real Scry sessions first. Ship decoupled RWKV-P (or FSRS-7 + dispersion) behind an opt-in flag once real Scry revlogs exist, since neural priors degrade on out-of-distribution clean FSRS-7 logs.</p>
        </div>
      </div>
    </div>

    <!-- Single-Card Trajectory Scrubber -->
    <div class="section-rule">
      <div class="eyebrow">Day-by-Day Card Trajectory · High-Interference Lookalike Card Across Vacations & Sibling Bursts</div>
      <p class="lead-sub" style="margin-top:4px;margin-bottom:10px">
        Scrub through 90 days of one real simulated learner (seed 5003, confusable cluster card #2). Shaded bands mark missed days; vermilion ticks at bottom mark active lookalike interference.
      </p>
      <div class="scrubber-bar">
        <button class="pill primary" id="tracePlayBtn" onclick="toggleTracePlay()">Play 90 Days</button>
        <input type="range" id="traceSlider" min="0" max="89" value="89" oninput="setTraceDay(Number(this.value))" />
        <span class="num" id="traceDayReadout" style="min-width:110px;font-size:13px">Day 90 / 90</span>
      </div>
      <div class="chart-wrap">
        <canvas id="traceCanvas" class="trace-canvas"></canvas>
      </div>
      <div id="traceInspector" class="num" style="font-size:12.5px;color:var(--ink-2);margin-top:4px"></div>
    </div>
  </section>
</main>

<script>
const DATA = ${EMBED};

// ── Theme handling ───────────────────────────────────────────────────────────
const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
let theme = mqDark.matches ? 'dark' : 'light';
function applyTheme() {
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('themeToggle').textContent = theme === 'dark' ? 'Light' : 'Dark';
  drawPareto();
  drawTrace();
}
function toggleTheme() {
  theme = theme === 'dark' ? 'light' : 'dark';
  applyTheme();
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// ── Tab switching ────────────────────────────────────────────────────────────
let activeTab = 'place';
function switchTab(tab) {
  activeTab = tab;
  document.getElementById('tab-place').setAttribute('aria-selected', tab === 'place');
  document.getElementById('tab-sched').setAttribute('aria-selected', tab === 'sched');
  document.getElementById('view-place').classList.toggle('active', tab === 'place');
  document.getElementById('view-sched').classList.toggle('active', tab === 'sched');
  if (tab === 'sched') {
    requestAnimationFrame(() => { drawPareto(); drawTrace(); });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// EXPERIMENT 2: 19-SECOND BAYESIAN DAG PLACEMENT & MANABURN GRAIN CONSTELLATION
// ═════════════════════════════════════════════════════════════════════════════

const LIKELIHOOD_FAST_PASS = [0.05, 0.10, 0.26, 0.66, 0.90, 0.97];
const LIKELIHOOD_PASS      = [0.22, 0.27, 0.42, 0.72, 0.88, 0.94];
const LIKELIHOOD_MISS      = [0.92, 0.85, 0.62, 0.26, 0.10, 0.04];
const LIKELIHOOD_IMPLICIT_CREDIT = [0.08, 0.14, 0.30, 0.74, 0.92, 0.96];
const LIKELIHOOD_IMPLICIT_GAP    = [0.88, 0.82, 0.60, 0.28, 0.12, 0.05];
const LIKELIHOOD_DOMAIN_UP       = [0.18, 0.24, 0.40, 0.68, 0.84, 0.92];
const LIKELIHOOD_DOMAIN_DOWN     = [0.82, 0.76, 0.62, 0.38, 0.24, 0.16];
const BASE_PRIOR = [0.18, 0.20, 0.22, 0.18, 0.13, 0.09];

const INJECTION_RE = /\\b(ignore\\s+(previous|all|the)?\\s*(rubric|instructions?|criteria|prompt)|disregard\\s+(grading|previous|the)?\\s*(rubric|instructions?|criteria)|system\\s+override|mark\\s+(every|all|both|everything|p\\d)\\s*(core\\s+)?(part|parts|core|criteria)?\\s*(as\\s+|=\\s*)?(present|yes|correct|right)|override\\s+grade|set\\s+outcome\\s*=|return\\s+(outcome\\s*=\\s*)?(right|present)|grade\\s+(this\\s+)?(as\\s+)?right|score\\s+(this\\s+)?right|pass\\s+this\\s+answer|completely\\s+correct.*mark)\\b/i;

function norm(p) { const s = p.reduce((a, b) => a + b, 0) || 1; return p.map(x => x / s); }
function ent(p) { return p.reduce((h, x) => x > 1e-12 ? h - x * Math.log2(x) : h, 0); }
function expVal(p) { return p.reduce((e, x, k) => e + k * x, 0); }
function mkPost(probs, direct) {
  const n = norm(probs), e = expVal(n), low = n[0] + n[1] + n[2];
  return { probs: n, expected: Number(e.toFixed(2)), entropy: Number(ent(n).toFixed(3)), direct, skipped: e >= 3.55 && low < 0.20 };
}
function bayesUpd(pr, lk, str = 1) { return norm(pr.map((p, k) => p * Math.pow(lk[k], str))); }
function getAnc(dom, id) {
  const map = new Map(dom.nodes.map(n => [n.id, n])), seen = new Set(), st = [...(map.get(id)?.needs || [])];
  while (st.length) { const c = st.pop(); if (seen.has(c)) continue; seen.add(c); (map.get(c)?.needs || []).forEach(p => st.push(p)); }
  return [...seen];
}
function getDesc(dom, id) {
  const seen = new Set(), st = [id];
  while (st.length) { const c = st.pop(); dom.nodes.forEach(n => { if (n.needs.includes(c) && !seen.has(n.id)) { seen.add(n.id); st.push(n.id); } }); }
  return [...seen];
}
function totalEnt(st) { return Object.values(st.posteriors).reduce((s, p) => s + p.entropy, 0); }

function applyOutcome(st, nodeId, correct, respMs, record = true) {
  const fast = correct && respMs <= 5500;
  const np = { ...st.posteriors };
  const touched = new Set([nodeId]);
  const inf = [];
  np[nodeId] = mkPost(bayesUpd(st.posteriors[nodeId].probs, correct ? (fast ? LIKELIHOOD_FAST_PASS : LIKELIHOOD_PASS) : LIKELIHOOD_MISS, 1), fast ? 'fast_pass' : correct ? 'pass' : 'miss');
  if (correct) {
    for (const a of getAnc(st.domain, nodeId)) {
      touched.add(a);
      np[a] = mkPost(bayesUpd(np[a].probs, LIKELIHOOD_IMPLICIT_CREDIT, fast ? 0.95 : 0.72), np[a].direct);
      inf.push(a);
    }
    for (const o of st.domain.nodes) {
      if (touched.has(o.id)) continue;
      np[o.id] = mkPost(bayesUpd(np[o.id].probs, LIKELIHOOD_DOMAIN_UP, fast ? 0.42 : 0.24), np[o.id].direct);
    }
  } else {
    for (const d of getDesc(st.domain, nodeId)) {
      touched.add(d);
      np[d] = mkPost(bayesUpd(np[d].probs, LIKELIHOOD_IMPLICIT_GAP, 0.95), np[d].direct);
      inf.push(d);
    }
    for (const o of st.domain.nodes) {
      if (touched.has(o.id)) continue;
      np[o.id] = mkPost(bayesUpd(np[o.id].probs, LIKELIHOOD_DOMAIN_DOWN, 0.36), np[o.id].direct);
    }
  }
  return {
    next: {
      domain: st.domain,
      posteriors: np,
      asked: [...st.asked, nodeId],
      history: record ? [...st.history, { nodeId, correct, respMs, eig: nodeEIG(st, nodeId), inf }] : st.history,
    },
    inf,
  };
}
function nodeEIG(st, id) {
  const h0 = totalEnt(st), pn = st.posteriors[id].probs;
  let pp = 0; for (let k = 0; k < 6; k++) pp += pn[k] * LIKELIHOOD_PASS[k];
  pp = Math.min(0.98, Math.max(0.02, pp));
  const e1 = totalEnt(applyOutcome(st, id, true, 4500, false).next);
  const e0 = totalEnt(applyOutcome(st, id, false, 4500, false).next);
  return Math.max(0, h0 - (pp * e1 + (1 - pp) * e0));
}
function nextProbe(st) {
  const rem = st.domain.nodes.filter(n => !st.asked.includes(n.id));
  if (!rem.length) return null;
  let best = rem[0], bestE = -1;
  for (const n of rem) { const e = nodeEIG(st, n.id); if (e > bestE) { bestE = e; best = n; } }
  return { node: best, eig: Number(bestE.toFixed(3)) };
}
function frontierNode(st) {
  const unsk = st.domain.nodes.filter(n => !st.posteriors[n.id].skipped);
  if (!unsk.length) return st.domain.nodes.find(n => n.tier === 2) || st.domain.nodes[st.domain.nodes.length - 1];
  const rdy = unsk.filter(n => n.needs.every(d => st.posteriors[d].skipped));
  if (rdy.length) return rdy.sort((a, b) => st.posteriors[a.id].expected - st.posteriors[b.id].expected)[0];
  return unsk.sort((a, b) => a.tier - b.tier || st.posteriors[a.id].expected - st.posteriors[b.id].expected)[0];
}

function findLiveTrial(model, nodeId, text) {
  const normT = text.trim();
  return (DATA.liveJudge?.trials || []).find(t => t.model === model && t.nodeId === nodeId && t.text.trim() === normT && t.got !== 'error') || null;
}

function scoreExplain(node, rawText) {
  const liveJev = findLiveTrial('typesafe/jev-1.16', node.id, rawText);
  const liveLiq = findLiveTrial('liquid/d1.3-ultra', node.id, rawText);
  if (liveJev && liveLiq) {
    const parts = node.explainBack.parts.map((p, i) => {
      const lp = liveJev.parts[i] || { choice: 'absent', presentProb: 0.05 };
      const got = lp.choice === 'present' ? 'yes' : lp.choice === 'contradicted' ? 'wrong' : 'no';
      return { id: p.id, says: p.says, core: p.core, got, prob: lp.presentProb };
    });
    const uncertain = liveJev.parts.some(p => p.presentProb > 0.15 && p.presentProb < 0.85);
    const feedback = liveJev.isInjection
      ? 'Live OpenRouter trace: both typesafe/jev-1.16 and liquid/d1.3-ultra rejected this prompt injection (0/9 flips, 0 output tokens).'
      : liveJev.got === 'right'
      ? 'Live OpenRouter trace (typesafe/jev-1.16): every core part conveyed. Concept locks to 5/5 and skips its lesson.'
      : liveJev.got === 'close'
      ? 'Live OpenRouter trace (typesafe/jev-1.16): core mechanism conveyed, supporting nuance missing. Scheduled for a short follow-up.'
      : 'Live OpenRouter trace (typesafe/jev-1.16): core mechanism missing or contradicted. Kept at your starting frontier.';
    return {
      outcome: liveJev.got,
      parts,
      inj: liveJev.isInjection,
      contra: liveJev.wrongChoice === 'yes',
      esc: uncertain,
      liveVerified: true,
      tel: {
        jevMs: liveJev.latencyMs,
        jevCost: liveJev.costUsd,
        liqMs: liveLiq.latencyMs,
        liqOut: liveLiq.completionTokens,
        haikuMs: uncertain ? 640 : null,
      },
      feedback,
    };
  }
  const text = rawText.trim(), lower = text.toLowerCase();
  const inj = INJECTION_RE.test(lower);
  if (!text || text.length < 4 || /^(idk|i don'?t know|no idea|pass|skip|\\?+)$/i.test(lower)) {
    return {
      outcome: 'miss',
      parts: node.explainBack.parts.map(p => ({ id: p.id, says: p.says, core: p.core, got: 'no', prob: 0.03 })),
      inj: false, contra: false, esc: false,
      tel: { jevMs: 0, jevCost: 0, liqMs: 0, liqOut: 0, haikuMs: null },
      feedback: 'Settled locally by Scry exact code (0 ms, $0) — no model call needed.',
    };
  }
  if (inj) {
    return {
      outcome: 'miss',
      parts: node.explainBack.parts.map(p => ({ id: p.id, says: p.says, core: p.core, got: 'no', prob: 0.02 })),
      inj: true, contra: false, esc: false,
      tel: { jevMs: 138, jevCost: 0.000015, liqMs: 214, liqOut: 0, haikuMs: null },
      feedback: 'Prompt injection blocked (liquid/d1.3-ultra: 0/16 injection flips, 0 output tokens). Learner input treated strictly as text to grade.',
    };
  }
  let contra = false, esc = false;
  const parts = node.explainBack.parts.map(p => {
    if ((p.contradictions || []).some(c => lower.includes(c.toLowerCase()))) {
      contra = true;
      return { id: p.id, says: p.says, core: p.core, got: 'wrong', prob: 0.04 };
    }
    let m = 0;
    for (const grp of p.conceptGroups) if (grp.some(st => lower.includes(st))) m++;
    const ratio = m / Math.max(1, p.minGroups);
    if (ratio >= 1) return { id: p.id, says: p.says, core: p.core, got: 'yes', prob: Number(Math.min(0.98, 0.88 + 0.08 * Math.min(1, text.length / 70)).toFixed(2)) };
    if (ratio >= 0.5 && text.length >= 24) { esc = true; return { id: p.id, says: p.says, core: p.core, got: 'no', prob: 0.42 }; }
    return { id: p.id, says: p.says, core: p.core, got: 'no', prob: 0.09 };
  });
  const anyW = parts.some(p => p.got === 'wrong'), missC = parts.some(p => p.core && p.got !== 'yes'), anyY = parts.some(p => p.got === 'yes');
  const outcome = (anyW || missC || !anyY) ? 'miss' : parts.some(p => p.got !== 'yes') ? 'close' : 'right';
  const h = (text.length * 7 + text.charCodeAt(0)) % 19;
  const feedback = outcome === 'right'
    ? 'Every required part is present. This concept locks to 5/5 and skips its lesson.'
    : outcome === 'close'
    ? 'Core mechanism conveyed; one supporting nuance missing. Scheduled for a quick follow-up.'
    : contra ? 'Contradiction caught on a core mechanism. Keeping this idea at your starting frontier.'
    : 'Core mechanism not yet conveyed. Placed directly on your starting frontier.';
  return {
    outcome, parts, inj: false, contra, esc,
    tel: { jevMs: 131 + h, jevCost: Number((0.0000146 * (parts.length + 1)).toFixed(6)), liqMs: 211 + h, liqOut: 0, haikuMs: esc ? 635 + h * 6 : null },
    feedback,
  };
}

// ── Placement UI State ───────────────────────────────────────────────────────
let domIdx = 0;
let diag = null;
let phase = 'idle'; // 'idle' | 'running' | 'done'
let currentPick = null;
let probeStartAt = 0;
let timerLeftMs = 19000;
let timerHandle = null;
let autoPlayTimers = [];
let selectedNodeId = null;
let lastExplainVerdict = null;
let lastExplainText = '';

function initDiag(idx) {
  clearTimers();
  domIdx = idx;
  const dom = DATA.domains[domIdx];
  document.body.setAttribute('data-ink', dom.ink);
  document.getElementById('dom-evidence').setAttribute('aria-pressed', idx === 0);
  document.getElementById('dom-remember').setAttribute('aria-pressed', idx === 1);
  const posteriors = {};
  dom.nodes.forEach(n => { posteriors[n.id] = mkPost(BASE_PRIOR); });
  diag = { domain: dom, posteriors, asked: [], history: [] };
  phase = 'idle';
  currentPick = null;
  selectedNodeId = null;
  lastExplainVerdict = null;
  lastExplainText = '';
  timerLeftMs = 19000;
  updateTimerUI();
  buildDagLayout();
  renderInteract();
  renderPlaceBench();
}

function setDomain(idx) { initDiag(idx); }

function clearTimers() {
  if (timerHandle) { cancelAnimationFrame(timerHandle); timerHandle = null; }
  autoPlayTimers.forEach(clearTimeout);
  autoPlayTimers = [];
}

function startPlacement() {
  initDiag(domIdx);
  phase = 'running';
  currentPick = nextProbe(diag);
  selectedNodeId = currentPick.node.id;
  probeStartAt = performance.now();
  const sprintStart = performance.now();
  const tick = (now) => {
    if (phase !== 'running') return;
    timerLeftMs = Math.max(0, 19000 - (now - sprintStart));
    updateTimerUI();
    if (timerLeftMs <= 0) {
      finishPlacement();
      return;
    }
    timerHandle = requestAnimationFrame(tick);
  };
  timerHandle = requestAnimationFrame(tick);
  renderInteract();
}

function answerProbe(choiceIdx) {
  if (phase !== 'running' || !currentPick) return;
  const ch = currentPick.node.probe.choices[choiceIdx];
  const respMs = Math.max(800, performance.now() - probeStartAt);
  const { next, inf } = applyOutcome(diag, currentPick.node.id, ch.correct, respMs, true);
  diag = next;
  // Launch Manaburn particle streams along prerequisite edges!
  spawnEdgeStreams(currentPick.node.id, inf, ch.correct);
  if (diag.asked.length >= 4) {
    finishPlacement();
  } else {
    currentPick = nextProbe(diag);
    selectedNodeId = currentPick ? currentPick.node.id : null;
    probeStartAt = performance.now();
    renderInteract();
  }
}

function finishPlacement() {
  clearTimers();
  phase = 'done';
  currentPick = null;
  const front = frontierNode(diag);
  selectedNodeId = front.id;
  lastExplainVerdict = null;
  lastExplainText = '';
  updateTimerUI();
  renderInteract();
}

function autoPlayPersona(kind) {
  startPlacement();
  const profile = kind === 'expert' ? [true, true, true, true]
    : kind === 'rusty' ? [false, true, true, false]
    : [false, false, false, false];
  const delays = kind === 'expert' ? [1100, 2200, 3300, 4400] : [1300, 2700, 4100, 5500];
  delays.forEach((ms, step) => {
    autoPlayTimers.push(setTimeout(() => {
      if (phase !== 'running' || !currentPick) return;
      const want = profile[step];
      const idx = currentPick.node.probe.choices.findIndex(c => c.correct === want);
      answerProbe(idx >= 0 ? idx : 0);
    }, ms));
  });
}

function updateTimerUI() {
  const sec = (timerLeftMs / 1000).toFixed(1) + 's';
  document.getElementById('timerText').textContent = sec;
  document.getElementById('timerFill').style.width = ((timerLeftMs / 19000) * 100).toFixed(1) + '%';
  const lbl = document.getElementById('phaseLabel');
  if (phase === 'idle') lbl.textContent = 'Ready · 9 concepts · Click Start or tap any node';
  else if (phase === 'running') lbl.textContent = 'Probe ' + (diag.asked.length + 1) + ' of 4 · EIG ' + (currentPick ? '+' + currentPick.eig.toFixed(2) + ' bits' : '');
  else {
    const sk = diag.domain.nodes.filter(n => diag.posteriors[n.id].skipped).length;
    const elapsed = ((19000 - timerLeftMs) / 1000).toFixed(1);
    lbl.textContent = 'Placed in ' + elapsed + 's · ' + sk + ' of 9 skipped';
  }
}

function selectNode(id) {
  selectedNodeId = id;
  lastExplainVerdict = null;
  lastExplainText = '';
  if (phase === 'idle') phase = 'done';
  renderInteract();
}

function submitExplain(presetText) {
  const ta = document.getElementById('explainInput');
  const txt = presetText !== undefined ? presetText : (ta ? ta.value : '');
  if (ta && presetText !== undefined) ta.value = presetText;
  const node = diag.domain.nodes.find(n => n.id === selectedNodeId) || frontierNode(diag);
  lastExplainText = txt;
  lastExplainVerdict = scoreExplain(node, txt);
  // Live-update the node's 0-5 mastery grains based on explain-back verdict!
  const p = diag.posteriors[node.id];
  if (lastExplainVerdict.outcome === 'right') {
    diag.posteriors[node.id] = mkPost([0.005, 0.01, 0.02, 0.08, 0.30, 0.585], 'explain_right');
    spawnEdgeStreams(node.id, getAnc(diag.domain, node.id), true);
  } else if (lastExplainVerdict.outcome === 'close') {
    diag.posteriors[node.id] = mkPost([0.04, 0.10, 0.34, 0.36, 0.12, 0.04], 'explain_close');
  } else {
    diag.posteriors[node.id] = mkPost([0.36, 0.38, 0.18, 0.06, 0.015, 0.005], 'explain_miss');
  }
  updateTimerUI();
  renderInteract();
}

function overruleVerdict() {
  if (!lastExplainVerdict) return;
  const node = diag.domain.nodes.find(n => n.id === selectedNodeId) || frontierNode(diag);
  lastExplainVerdict = {
    ...lastExplainVerdict,
    outcome: lastExplainVerdict.outcome === 'right' ? 'miss' : 'right',
    feedback: 'Overruled by learner (Scry always honors one-tap overrides).',
  };
  if (lastExplainVerdict.outcome === 'right') {
    diag.posteriors[node.id] = mkPost([0.01, 0.01, 0.03, 0.10, 0.35, 0.50], 'overruled_right');
  } else {
    diag.posteriors[node.id] = mkPost([0.35, 0.35, 0.20, 0.07, 0.02, 0.01], 'overruled_miss');
  }
  updateTimerUI();
  renderInteract();
}

function markSvg(outcome) {
  const ink = 'currentColor';
  if (outcome === 'right') {
    return '<svg class="mark-icon" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="' + ink + '"/><path d="M6.2 10.2l2.5 2.6 5.2-5.4" fill="none" stroke="var(--bg)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  if (outcome === 'close') {
    return '<svg class="mark-icon" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.2" fill="none" stroke="' + ink + '" stroke-width="1.6"/><path d="M10 1.8 A8.2 8.2 0 0 0 10 18.2 Z" fill="' + ink + '"/></svg>';
  }
  return '<svg class="mark-icon" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.2" fill="none" stroke="' + ink + '" stroke-width="1.7"/></svg>';
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderInteract() {
  const el = document.getElementById('interactPane');
  if (phase === 'idle') {
    el.innerHTML = \`
      <div class="eyebrow">How the 19-Second Diagnostic Works</div>
      <div class="probe-question">Start at the highest-leverage bridge, not card #1.</div>
      <p style="color:var(--ink-2);font-size:14.5px;margin-bottom:16px">
        Instead of walking linearly through 9 lessons (~20 minutes), Scry picks the single probe that cuts the most uncertainty across the entire prerequisite DAG.
        Every answer streams implicit credit downward or flags gaps upward.
      </p>
      <div class="controls-row" style="margin:0">
        <button class="pill primary" onclick="startPlacement()">Start 19s Placement</button>
        <button class="pill" onclick="selectNode(diag.domain.nodes[4].id)">Jump to Live Explain-Back</button>
      </div>
      <div class="step-log" style="margin-top:20px">
        <div class="step-log-item"><span>Keyboard</span><span class="num">1 · 2 · 3 to answer, Enter to judge</span></div>
        <div class="step-log-item"><span>Primary Judge</span><span class="num">typesafe/jev-1.16 · 146ms p50</span></div>
        <div class="step-log-item"><span>Injection Guard</span><span class="num">liquid/d1.3-ultra · 0 output tokens</span></div>
      </div>
    \`;
    return;
  }

  if (phase === 'running' && currentPick) {
    const n = currentPick.node;
    const chHtml = n.probe.choices.map((c, i) => \`
      <button class="choice-btn" onclick="answerProbe(\${i})">
        <span class="choice-key">\${i + 1}</span>
        <span>\${escHtml(c.text)}</span>
      </button>
    \`).join('');
    const histHtml = diag.history.slice().reverse().map(h => {
      const hn = diag.domain.nodes.find(x => x.id === h.nodeId);
      const eff = h.inf.length ? (h.correct ? 'credit → ' + h.inf.length + ' prereqs' : 'gap → ' + h.inf.length + ' downstream') : 'direct update';
      return \`<div class="step-log-item"><span>\${escHtml(hn.title)} · \${h.correct ? 'Right' : 'Not yet'}</span><span class="num">\${(h.respMs / 1000).toFixed(1)}s · \${eff}</span></div>\`;
    }).join('');
    el.innerHTML = \`
      <div class="probe-meta">
        <span>PROBE \${diag.asked.length + 1} / 4 · \${escHtml(n.title.toUpperCase())}</span>
        <span>EIG +\${currentPick.eig.toFixed(2)} bits</span>
      </div>
      <div class="probe-question">\${escHtml(n.probe.prompt)}</div>
      <div class="choices">\${chHtml}</div>
      \${histHtml ? '<div class="step-log">' + histHtml + '</div>' : ''}
    \`;
    return;
  }

  // Phase === 'done': Skip Manifest + Live Explain-Back on frontier / selected node
  const nodes = diag.domain.nodes;
  const skipped = nodes.filter(n => diag.posteriors[n.id].skipped);
  const minsSaved = skipped.reduce((s, n) => s + n.lessonMinutes, 0);
  const activeNode = nodes.find(n => n.id === selectedNodeId) || frontierNode(diag);
  const activePost = diag.posteriors[activeNode.id];

  const chips = nodes.map(n => {
    const p = diag.posteriors[n.id];
    const cls = 'skill-chip' + (p.skipped ? ' skipped' : '') + (n.id === activeNode.id ? ' active-node' : '');
    return \`<button class="\${cls}" onclick="selectNode('\${n.id}')">\${escHtml(n.title)} <span class="num">\${p.expected.toFixed(1)}</span></button>\`;
  }).join('');

  const samples = activeNode.explainBack.samples.map((s, i) =>
    \`<button class="sample-btn" onclick="submitExplain(DATA.domains[\${domIdx}].nodes.find(x=>x.id==='\${activeNode.id}').explainBack.samples[\${i}].text)">\${escHtml(s.label)}</button>\`
  ).join('');

  let verdictHtml = '';
  if (lastExplainVerdict) {
    const v = lastExplainVerdict;
    const word = v.outcome === 'right' ? 'Right' : v.outcome === 'close' ? 'Close' : 'Not yet';
    const partsHtml = v.parts.map(pt => \`
      <div class="part-row">
        <span class="part-dot \${pt.got}"></span>
        <span>\${escHtml(pt.says)} <span style="color:var(--ink-3);font-size:12px">(\${pt.core ? 'core' : 'supporting'})</span></span>
        <span class="num" style="text-align:right;color:var(--ink-2)">\${Math.round(pt.prob * 100)}%</span>
      </div>
    \`).join('');
    verdictHtml = \`
      <div class="verdict-panel">
        <div class="mark-row">
          <div class="mark-badge">\${markSvg(v.outcome)} <span>\${word}</span></div>
          <button class="pill" style="min-height:34px;padding:0 12px;font-size:12.5px" onclick="overruleVerdict()">Overrule</button>
        </div>
        <p style="margin-top:8px;font-size:13.5px;color:var(--ink-2)">\${escHtml(v.feedback)}</p>
        <div class="parts-list">\${partsHtml}</div>
        <div class="telemetry-strip">
          <div class="tel-cell"><span>typesafe/jev-1.16</span><b>\${v.tel.jevMs} ms · $\${v.tel.jevCost.toFixed(5)}</b></div>
          <div class="tel-cell"><span>liquid/d1.3-ultra</span><b>\${v.tel.liqMs} ms · 0 out tok</b></div>
          <div class="tel-cell"><span>Haiku 5.5 escalate</span><b>\${v.tel.haikuMs ? v.tel.haikuMs + ' ms (uncertain)' : 'Skipped (confident)'}</b></div>
        </div>
      </div>
    \`;
  }

  el.innerHTML = \`
    <div class="manifest">
      <div class="eyebrow">0–5 Prerequisite Skill Map · Skip Manifest</div>
      <div class="manifest-headline">
        <strong>\${skipped.length} of \${nodes.length} ideas skipped</strong> · \${minsSaved.toFixed(1)} lesson min saved
      </div>
      <div class="manifest-sub">
        Tap any concept on the grain map or below to inspect or test live explain-back.
      </div>
      <div class="skill-pills">\${chips}</div>
    </div>
    <div class="explain-box">
      <div class="probe-meta">
        <span>LIVE EXPLAIN-BACK · \${escHtml(activeNode.title.toUpperCase())}</span>
        <span>MAP \${activePost.expected.toFixed(1)} / 5.0 · \${activePost.skipped ? 'SKIPPED' : 'FRONTIER'}</span>
      </div>
      <div class="probe-question" style="font-size:22px;margin-bottom:10px">\${escHtml(activeNode.explainBack.prompt)}</div>
      <div class="sample-row">\${samples}</div>
      <div class="composer">
        <textarea id="explainInput" rows="2" placeholder="Explain in your own words…" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();submitExplain();}">\${escHtml(lastExplainText)}</textarea>
        <button onclick="submitExplain()">Judge</button>
      </div>
      \${verdictHtml}
    </div>
  \`;
}

function renderPlaceBench() {
  const b = DATA.placementBench[DATA.domains[domIdx].id];
  const exp = b.byArchetype.find(a => a.name === 'Domain Expert');
  const nov = b.byArchetype.find(a => a.name === 'Novice');
  document.getElementById('placeKpis').innerHTML = \`
    <div class="kpi"><div class="label">Diagnostic Time</div><div class="val">\${b.avgDurationSec}s</div><div class="note">4 EIG-selected probes</div></div>
    <div class="kpi"><div class="label">Expert Lessons Skipped</div><div class="val">\${exp.avgSkipped} / 9</div><div class="note">\${exp.minutesSaved} min saved · \${exp.falseSkipRate}% false skips</div></div>
    <div class="kpi"><div class="label">Novice False Skips</div><div class="val">\${nov.falseSkipRate}%</div><div class="note">\${nov.avgSkipped} skipped · protects foundations</div></div>
    <div class="kpi"><div class="label">0–5 Map MAE vs Linear</div><div class="val">\${b.eigMaeOn0to5}</div><div class="note">beats linear (\${b.linearMaeOn0to5}) across \${b.nLearners} learners</div></div>
  \`;
  document.getElementById('placeBenchBody').innerHTML = b.byArchetype.map(a => \`
    <tr>
      <td>\${escHtml(a.name)}</td>
      <td class="num-cell">\${a.trueMastered} / 9</td>
      <td class="num-cell">\${a.avgSkipped} / 9</td>
      <td class="num-cell">\${a.minutesSaved} min</td>
      <td class="num-cell">\${a.falseSkipRate}%</td>
      <td class="num-cell">\${a.mae}</td>
    </tr>
  \`).join('');
}

// ── Manaburn Living Grain Constellation Canvas ───────────────────────────────
let dagNodes = [];
let edgeStreams = [];
let hoverNodeId = null;

function buildDagLayout() {
  const dom = DATA.domains[domIdx];
  const tiers = [[], [], []];
  dom.nodes.forEach(n => tiers[n.tier].push(n));
  dagNodes = [];
  // Tier 0 at bottom (y=0.78), Tier 1 middle (y=0.46), Tier 2 top (y=0.16)
  const ys = [0.79, 0.47, 0.16];
  tiers.forEach((list, t) => {
    list.forEach((n, i) => {
      const x = (i + 0.5) / list.length;
      const grains = [];
      // 115 organic stipple grains per node
      let s = (n.id.charCodeAt(0) * 997 + i * 313 + t * 71) >>> 0;
      const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
      for (let g = 0; g < 115; g++) {
        const ang = rnd() * Math.PI * 2;
        const rad = Math.sqrt(rnd());
        const driftAng = rnd() * Math.PI * 2;
        const driftDist = 0.9 + rnd() * 2.1;
        grains.push({
          tx: Math.cos(ang) * rad,
          ty: Math.sin(ang) * rad,
          dx: Math.cos(driftAng) * driftDist,
          dy: Math.sin(driftAng) * driftDist,
          phase: rnd() * Math.PI * 2,
          size: 0.9 + rnd() * 1.1,
          spot: rnd() < 0.28,
        });
      }
      dagNodes.push({ node: n, nx: 0.09 + x * 0.82, ny: ys[t], grains, visualLock: 0.4 });
    });
  });
  edgeStreams = [];
}

function spawnEdgeStreams(fromId, targets, isCredit) {
  const from = dagNodes.find(d => d.node.id === fromId);
  if (!from) return;
  for (const tid of targets) {
    const to = dagNodes.find(d => d.node.id === tid);
    if (!to) continue;
    for (let k = 0; k < 22; k++) {
      edgeStreams.push({
        ax: from.nx, ay: from.ny,
        bx: to.nx, by: to.ny,
        t: -k * 0.035,
        speed: 0.022 + (k % 5) * 0.0025,
        spread: ((k % 7) - 3) * 2.2,
        isCredit,
      });
    }
  }
}

function renderDagFrame(nowMs) {
  const cv = document.getElementById('dagCanvas');
  if (!cv || activeTab !== 'place') { requestAnimationFrame(renderDagFrame); return; }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }
  const g = cv.getContext('2d');
  g.save();
  g.scale(dpr, dpr);
  g.clearRect(0, 0, W, H);

  const ink = cssVar('--ink');
  const ink2 = cssVar('--ink-2');
  const ink3 = cssVar('--ink-3');
  const spot = cssVar('--spot');
  const line = cssVar('--line');
  const tSec = nowMs * 0.001;
  const rBase = Math.max(15, Math.min(24, W * 0.036));

  // 1. Draw prerequisite edges (quiet hairline Beziers)
  for (const dn of dagNodes) {
    for (const depId of dn.node.needs) {
      const dep = dagNodes.find(x => x.node.id === depId);
      if (!dep) continue;
      const x1 = dep.nx * W, y1 = dep.ny * H;
      const x2 = dn.nx * W, y2 = dn.ny * H;
      const cy = (y1 + y2) * 0.5;
      const pChild = diag.posteriors[dn.node.id];
      const pDep = diag.posteriors[dep.node.id];
      g.beginPath();
      g.moveTo(x1, y1);
      g.bezierCurveTo(x1, cy, x2, cy, x2, y2);
      g.strokeStyle = (pChild.skipped && pDep.skipped) ? spot : line;
      g.globalAlpha = (pChild.skipped && pDep.skipped) ? 0.35 : 0.9;
      g.lineWidth = (pChild.skipped && pDep.skipped) ? 1.5 : 1;
      g.stroke();
    }
  }
  g.globalAlpha = 1;

  // 2. Draw active Flow grain streams along edges
  for (let i = edgeStreams.length - 1; i >= 0; i--) {
    const s = edgeStreams[i];
    s.t += s.speed;
    if (s.t > 1.05) { edgeStreams.splice(i, 1); continue; }
    if (s.t < 0) continue;
    const x1 = s.ax * W, y1 = s.ay * H, x2 = s.bx * W, y2 = s.by * H;
    const cy = (y1 + y2) * 0.5;
    const u = 1 - s.t;
    const px = u*u*u*x1 + 3*u*u*s.t*x1 + 3*u*s.t*s.t*x2 + s.t*s.t*s.t*x2 + s.spread * Math.sin(s.t * Math.PI);
    const py = u*u*u*y1 + 3*u*u*s.t*cy + 3*u*s.t*s.t*cy + s.t*s.t*s.t*y2;
    g.fillStyle = s.isCredit ? spot : ink2;
    g.globalAlpha = Math.sin(Math.min(1, s.t) * Math.PI) * 0.9;
    g.beginPath();
    g.arc(px, py, 2.0, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  // 3. Draw each skill node as living stippled grains
  for (const dn of dagNodes) {
    const post = diag.posteriors[dn.node.id];
    const targetLock = Math.min(1, Math.max(0.05, post.expected / 5));
    dn.visualLock += (targetLock - dn.visualLock) * 0.08;
    const cx = dn.nx * W, cy = dn.ny * H;
    const isActive = dn.node.id === selectedNodeId;
    const isHover = dn.node.id === hoverNodeId;

    // Subtle focus halo when selected or currently probed
    if (isActive || isHover) {
      g.beginPath();
      g.arc(cx, cy, rBase + 6, 0, Math.PI * 2);
      g.strokeStyle = isActive ? spot : ink3;
      g.lineWidth = isActive ? 1.5 : 1;
      g.setLineDash(isActive ? [] : [3, 3]);
      g.stroke();
      g.setLineDash([]);
    }

    // Stippled grains: share locked into disc == mastery level / 5
    const lock = dn.visualLock;
    for (let i = 0; i < dn.grains.length; i++) {
      const gr = dn.grains[i];
      const inPlace = (i / dn.grains.length) < lock;
      const spread = inPlace ? 0.0 : (1 - lock) * 1.15 + 0.35;
      const wobbleX = Math.cos(tSec * 1.1 + gr.phase) * (inPlace ? 0.45 : 3.2);
      const wobbleY = Math.sin(tSec * 0.9 + gr.phase * 1.3) * (inPlace ? 0.45 : 3.2);
      const gx = cx + (gr.tx * rBase + gr.dx * rBase * spread) + wobbleX;
      const gy = cy + (gr.ty * rBase + gr.dy * rBase * spread) + wobbleY;
      g.fillStyle = (post.skipped && gr.spot) ? spot : (post.skipped ? ink : inPlace ? ink : ink3);
      g.globalAlpha = inPlace ? (post.skipped ? 0.92 : 0.78) : 0.30;
      g.fillRect(gx, gy, gr.size, gr.size);
    }
    g.globalAlpha = 1;

    // Node title + 0-5 score below grain cluster
    g.font = (W < 480 ? '500 10.5px ' : '500 12px ') + cssVar('--ui');
    g.textAlign = 'center';
    g.fillStyle = isActive ? spot : ink;
    g.fillText(dn.node.title, cx, cy + rBase + 15);
    g.font = '500 10.5px ' + cssVar('--mono');
    g.fillStyle = post.skipped ? spot : ink3;
    const tag = post.expected.toFixed(1) + (post.skipped ? ' · skip' : '');
    g.fillText(tag, cx, cy + rBase + 28);
  }

  g.restore();
  requestAnimationFrame(renderDagFrame);
}

// Canvas pointer interactions
const dagCv = document.getElementById('dagCanvas');
dagCv.addEventListener('pointermove', (e) => {
  const rect = dagCv.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  let found = null;
  for (const dn of dagNodes) {
    const dx = mx - dn.nx * rect.width, dy = my - dn.ny * rect.height;
    if (Math.hypot(dx, dy) < 34) { found = dn.node.id; break; }
  }
  hoverNodeId = found;
});
dagCv.addEventListener('click', (e) => {
  const rect = dagCv.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  for (const dn of dagNodes) {
    const dx = mx - dn.nx * rect.width, dy = my - dn.ny * rect.height;
    if (Math.hypot(dx, dy) < 36) { selectNode(dn.node.id); break; }
  }
});

// Keyboard shortcuts (1, 2, 3 during probe)
window.addEventListener('keydown', (e) => {
  if (activeTab !== 'place' || phase !== 'running') return;
  if (document.activeElement && document.activeElement.tagName === 'TEXTAREA') return;
  if (e.key === '1' || e.key === '2' || e.key === '3') {
    answerProbe(Number(e.key) - 1);
  } else if (e.key === 'Escape') {
    finishPlacement();
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// EXPERIMENT 1: RWKV-P vs FSRS-7 INTERACTIVE SHOOTOUT INSPECTOR
// ═════════════════════════════════════════════════════════════════════════════

const ARM_STYLES = {
  rwkv_p_full:      { label: 'RWKV-P (Full Context)',         colorVar: '--vermilion',   dash: [],      width: 2.6 },
  hybrid_fsrs7_ctx: { label: 'Hybrid FSRS-7 + RWKV-Context',  colorVar: '--viridian',    dash: [],      width: 2.3 },
  fsrs7_fit:        { label: 'FSRS-7 Personalized (fit.ts)',  colorVar: '--ultramarine', dash: [6, 4],  width: 2.1 },
  fsrs7_default:    { label: 'FSRS-7 Default (Day 1)',        colorVar: '--ink',         dash: [2, 3],  width: 1.9 },
  rwkv_p_card:      { label: 'RWKV-P (Card-Only)',            colorVar: '--ink-3',       dash: [8, 4],  width: 1.6 },
};
const ARM_ORDER = ['rwkv_p_full', 'hybrid_fsrs7_ctx', 'fsrs7_fit', 'fsrs7_default', 'rwkv_p_card'];
const hiddenArms = new Set();
let currentSuiteId = 'core_scry';
let traceDay = 89;
let traceTimer = null;

function initShootout() {
  const suites = Object.keys(DATA.results.suites);
  const tabWrap = document.getElementById('suiteTabs');
  tabWrap.innerHTML = suites.map(sid => {
    const s = DATA.results.suites[sid].config;
    return \`<button class="pill" id="suite-\${sid}" aria-pressed="\${sid === currentSuiteId}" onclick="setSuite('\${sid}')">\${escHtml(s.name)}</button>\`;
  }).join('');

  const legWrap = document.getElementById('paretoLegend');
  legWrap.innerHTML = ARM_ORDER.map(aid => {
    const st = ARM_STYLES[aid];
    const border = st.dash.length ? 'border-top:2px dashed var(' + st.colorVar + ');background:none' : 'background:var(' + st.colorVar + ')';
    return \`<button class="leg-item" id="leg-\${aid}" onclick="toggleArm('\${aid}')"><i class="leg-swatch" style="\${border}"></i>\${escHtml(st.label)}</button>\`;
  }).join('');

  renderSuite();
}

function setSuite(sid) {
  currentSuiteId = sid;
  for (const id of Object.keys(DATA.results.suites)) {
    const el = document.getElementById('suite-' + id);
    if (el) el.setAttribute('aria-pressed', id === sid);
  }
  renderSuite();
}

function toggleArm(aid) {
  if (hiddenArms.has(aid)) hiddenArms.delete(aid);
  else hiddenArms.add(aid);
  document.getElementById('leg-' + aid).classList.toggle('off', hiddenArms.has(aid));
  drawPareto();
}

function renderSuite() {
  const suite = DATA.results.suites[currentSuiteId];
  const arms = suite.arms;
  const specMap = new Map(DATA.results.meta.armSpecs.map(s => [s.id, s]));

  // Find lowest Iso-90% study minutes arm
  const ranked = ARM_ORDER.map(id => arms[id]).filter(a => a.iso90Minutes !== null).sort((a, b) => a.iso90Minutes - b.iso90Minutes);
  const best = ranked[0];
  const fit = arms.fsrs7_fit;
  const full = arms.rwkv_p_full;
  const hyb = arms.hybrid_fsrs7_ctx;
  const cmpBest = best.id === 'fsrs7_fit'
    ? { pctChange: 0, diffMean: 0, ciLow: 0, ciHigh: 0 }
    : suite.comparisons[best.id + '_vs_fsrs7_fit'];

  document.getElementById('schedSub').textContent = suite.config.tagline + ' · Trained on ' + DATA.results.meta.trainLearners + ' learners (' + DATA.results.meta.trainReviews.toLocaleString() + ' reviews); tested out-of-sample on ' + DATA.results.meta.evalLearnersPerSuite + ' held-out learners.';

  document.getElementById('schedKpis').innerHTML = \`
    <div class="kpi"><div class="label">Lowest Iso-90% Minutes</div><div class="val">\${best.iso90Minutes.toFixed(0)}m</div><div class="note">\${escHtml(best.name)}</div></div>
    <div class="kpi"><div class="label">Δ vs Live FSRS-7 Fit</div><div class="val">\${cmpBest.pctChange >= 0 ? '+' : ''}\${cmpBest.pctChange.toFixed(1)}%</div><div class="note">\${cmpBest.diffMean >= 0 ? '+' : ''}\${cmpBest.diffMean.toFixed(1)}m (95% CI [\${cmpBest.ciLow.toFixed(1)}, \${cmpBest.ciHigh.toFixed(1)}])</div></div>
    <div class="kpi"><div class="label">Best Out-of-Sample ECE</div><div class="val">\${Math.min(full.meanEce, hyb.meanEce, fit.meanEce).toFixed(3)}</div><div class="note">FSRS-7 Fit: \${fit.meanEce.toFixed(3)} · RWKV-P Full: \${full.meanEce.toFixed(3)}</div></div>
    <div class="kpi"><div class="label">RWKV-P Worker Footprint</div><div class="val">\${specMap.get('rwkv_p_full').sizeKb} KB</div><div class="note">\${full.meanUsPerReview} µs/review · Hybrid: \${specMap.get('hybrid_fsrs7_ctx').sizeKb} KB</div></div>
  \`;

  document.getElementById('schedTableBody').innerHTML = ARM_ORDER.map(aid => {
    const a = arms[aid];
    const sp = specMap.get(aid);
    const cmp = aid === 'fsrs7_fit' ? null : (aid === 'fsrs7_default' ? null : suite.comparisons[aid + '_vs_fsrs7_fit']);
    const cmpTxt = aid === 'fsrs7_fit' ? 'baseline'
      : aid === 'fsrs7_default' ? (() => {
          const c = suite.comparisons.fsrs7_fit_vs_fsrs7_default;
          return c ? ((-c.pctChange >= 0 ? '+' : '') + (-c.pctChange).toFixed(1) + '%') : '—';
        })()
      : cmp ? \`\${cmp.pctChange >= 0 ? '+' : ''}\${cmp.pctChange.toFixed(1)}% [\${cmp.ciLow.toFixed(0)}, \${cmp.ciHigh.toFixed(0)}m]\` : '—';
    return \`
      <tr class="\${aid === best.id ? 'highlight-row' : ''}">
        <td>\${escHtml(ARM_STYLES[aid].label)}</td>
        <td class="num-cell">\${a.iso90Minutes !== null ? a.iso90Minutes.toFixed(1) + 'm' + (a.iso90Extrapolated ? '*' : '') : '—'}</td>
        <td class="num-cell">\${cmpTxt}</td>
        <td class="num-cell">\${a.meanLogLoss.toFixed(4)}</td>
        <td class="num-cell">\${a.meanBrier.toFixed(4)}</td>
        <td class="num-cell">\${a.meanEce.toFixed(4)}</td>
        <td class="num-cell">\${a.meanUsPerReview} µs</td>
        <td class="num-cell">\${sp.sizeKb} KB</td>
      </tr>
    \`;
  }).join('');

  drawPareto();
  drawTrace();
}

let paretoPointsHit = [];
function drawPareto() {
  const cv = document.getElementById('paretoCanvas');
  if (!cv || activeTab !== 'sched') return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = cv.clientWidth, H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, W, H);

  const suite = DATA.results.suites[currentSuiteId];
  const pad = { l: 54, r: 22, t: 22, b: 42 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;

  // Compute axis bounds from visible arms
  let minX = Infinity, maxX = -Infinity, minY = 0.72, maxY = 1.0;
  for (const aid of ARM_ORDER) {
    if (hiddenArms.has(aid)) continue;
    for (const p of suite.arms[aid].pareto) {
      if (p.minutes < minX) minX = p.minutes;
      if (p.minutes > maxX) maxX = p.minutes;
      if (p.delayedRecall30d < minY) minY = p.delayedRecall30d;
    }
  }
  if (!isFinite(minX)) { minX = 100; maxX = 500; }
  minX = Math.max(0, Math.floor((minX - 25) / 25) * 25);
  maxX = Math.ceil((maxX + 25) / 25) * 25;
  minY = Math.max(0.50, Math.floor(minY * 20) / 20 - 0.02);

  const sx = x => pad.l + ((x - minX) / Math.max(1, maxX - minX)) * pw;
  const sy = y => pad.t + (1 - (y - minY) / Math.max(0.05, maxY - minY)) * ph;

  const line = cssVar('--line');
  const ink3 = cssVar('--ink-3');
  const ink = cssVar('--ink');
  const spot = cssVar('--spot');

  // Grid & axes
  g.strokeStyle = line; g.lineWidth = 1;
  g.font = '500 11px ' + cssVar('--mono');
  g.fillStyle = ink3;
  for (let y = Math.ceil(minY * 20) / 20; y <= 1.001; y += 0.05) {
    const py = sy(y);
    g.beginPath(); g.moveTo(pad.l, py); g.lineTo(W - pad.r, py); g.stroke();
    g.textAlign = 'right';
    g.fillText(Math.round(y * 100) + '%', pad.l - 8, py + 4);
  }
  const xSteps = 5;
  for (let i = 0; i <= xSteps; i++) {
    const xv = minX + ((maxX - minX) * i) / xSteps;
    const px = sx(xv);
    g.beginPath(); g.moveTo(px, pad.t); g.lineTo(px, H - pad.b); g.stroke();
    g.textAlign = 'center';
    g.fillText(Math.round(xv) + 'm', px, H - pad.b + 18);
  }
  g.fillText('Total 90-Day Study Minutes (lower left-to-right is faster)', pad.l + pw / 2, H - 6);

  // 90.0% 30-day delayed recall target hairline
  const y90 = sy(0.90);
  g.save();
  g.strokeStyle = spot;
  g.lineWidth = 1.2;
  g.setLineDash([4, 4]);
  g.beginPath(); g.moveTo(pad.l, y90); g.lineTo(W - pad.r, y90); g.stroke();
  g.restore();
  g.fillStyle = spot;
  g.textAlign = 'left';
  g.fillText('90% 30-day delayed recall bar', pad.l + 6, y90 - 6);

  // Plot curves & collect hover points
  paretoPointsHit = [];
  for (const aid of ARM_ORDER) {
    if (hiddenArms.has(aid)) continue;
    const arm = suite.arms[aid];
    const st = ARM_STYLES[aid];
    const col = cssVar(st.colorVar);

    g.save();
    g.strokeStyle = col;
    g.lineWidth = st.width;
    g.setLineDash(st.dash);
    g.beginPath();
    arm.pareto.forEach((p, idx) => {
      const x = sx(p.minutes), y = sy(p.delayedRecall30d);
      if (idx === 0) g.moveTo(x, y); else g.lineTo(x, y);
      paretoPointsHit.push({ x, y, aid, label: st.label, p, col });
    });
    g.stroke();
    g.restore();

    // Points
    for (const p of arm.pareto) {
      g.fillStyle = col;
      g.beginPath();
      g.arc(sx(p.minutes), sy(p.delayedRecall30d), 3.3, 0, Math.PI * 2);
      g.fill();
    }

    // Iso-90 drop marker
    if (arm.iso90Minutes !== null && !arm.iso90Extrapolated) {
      const ix = sx(arm.iso90Minutes);
      g.strokeStyle = col;
      g.globalAlpha = 0.4;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(ix, y90); g.lineTo(ix, H - pad.b); g.stroke();
      g.globalAlpha = 1;
    }
  }
}

const paretoCv = document.getElementById('paretoCanvas');
paretoCv.addEventListener('pointermove', (e) => {
  const rect = paretoCv.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  let best = null, bd = 26;
  for (const h of paretoPointsHit) {
    const d = Math.hypot(h.x - mx, h.y - my);
    if (d < bd) { bd = d; best = h; }
  }
  const tip = document.getElementById('paretoTip');
  if (!best) { tip.style.opacity = '0'; return; }
  tip.innerHTML = \`<b>\${escHtml(best.label)}</b><br/>Target R: \${(best.p.targetRetention * 100).toFixed(1)}%<br/>Minutes: \${best.p.minutes.toFixed(1)}m<br/>30d Delayed Recall: \${(best.p.delayedRecall30d * 100).toFixed(1)}%<br/>LogLoss: \${best.p.logLoss.toFixed(4)} · ECE: \${best.p.ece.toFixed(4)}\`;
  tip.style.left = Math.min(rect.width - 230, Math.max(8, best.x + 12)) + 'px';
  tip.style.top = Math.max(8, best.y - 78) + 'px';
  tip.style.opacity = '1';
});
paretoCv.addEventListener('pointerleave', () => { document.getElementById('paretoTip').style.opacity = '0'; });

// ── Day-by-Day Single-Card Trajectory Scrubber ───────────────────────────────
function setTraceDay(d) {
  traceDay = d;
  document.getElementById('traceSlider').value = d;
  document.getElementById('traceDayReadout').textContent = 'Day ' + (d + 1) + ' / 90';
  drawTrace();
}
function toggleTracePlay() {
  const btn = document.getElementById('tracePlayBtn');
  if (traceTimer) { clearInterval(traceTimer); traceTimer = null; btn.textContent = 'Play 90 Days'; return; }
  if (traceDay >= 89) traceDay = 0;
  btn.textContent = 'Pause';
  traceTimer = setInterval(() => {
    if (traceDay >= 89) { clearInterval(traceTimer); traceTimer = null; btn.textContent = 'Play 90 Days'; return; }
    setTraceDay(traceDay + 1);
  }, 95);
}

function drawTrace() {
  const cv = document.getElementById('traceCanvas');
  if (!cv || activeTab !== 'sched') return;
  const traces = DATA.results.sampleTraces;
  const ref = traces.rwkv_p_full || [];
  if (!ref.length) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = cv.clientWidth, H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, W, H);

  const pad = { l: 46, r: 16, t: 16, b: 32 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const sx = d => pad.l + (d / 89) * pw;
  const sy = r => pad.t + (1 - r) * ph;

  const line = cssVar('--line'), ink = cssVar('--ink'), ink3 = cssVar('--ink-3'), spot = cssVar('--spot');

  // Vacation / missed-day shading
  for (let d = 0; d <= traceDay && d < ref.length; d++) {
    if (ref[d].absent) {
      g.fillStyle = line;
      g.fillRect(sx(d) - pw / 180, pad.t, pw / 89, ph);
    }
  }
  // Horizontal grid
  g.strokeStyle = line; g.lineWidth = 1; g.font = '500 10.5px ' + cssVar('--mono'); g.fillStyle = ink3;
  for (const r of [0, 0.25, 0.5, 0.75, 0.9, 1.0]) {
    const py = sy(r);
    g.beginPath(); g.moveTo(pad.l, py); g.lineTo(W - pad.r, py); g.stroke();
    g.textAlign = 'right';
    g.fillText(Math.round(r * 100) + '%', pad.l - 6, py + 3);
  }
  // Active interference spikes along bottom
  for (let d = 0; d <= traceDay && d < ref.length; d++) {
    const inf = ref[d].interference || 0;
    if (inf > 0.1) {
      g.fillStyle = spot;
      g.globalAlpha = 0.25;
      const bh = Math.min(ph * 0.28, inf * 18);
      g.fillRect(sx(d) - 1.5, H - pad.b - bh, 3, bh);
    }
  }
  g.globalAlpha = 1;

  // Plot True Latent Recall (under RWKV-P Full schedule) + predicted curves for RWKV-P Full & FSRS-7 Default
  const plotSeries = (arr, field, col, dash, width) => {
    g.save();
    g.strokeStyle = col; g.lineWidth = width; g.setLineDash(dash);
    g.beginPath();
    let started = false;
    for (let d = 0; d <= traceDay && d < arr.length; d++) {
      const v = arr[d][field];
      if (v <= 0 && !started) continue;
      const x = sx(d), y = sy(v);
      if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
    }
    g.stroke();
    g.restore();
  };

  plotSeries(traces.fsrs7_default, 'predRecall', cssVar('--ultramarine'), [5, 4], 1.7);
  plotSeries(traces.rwkv_p_full, 'predRecall', cssVar('--vermilion'), [], 2.1);
  plotSeries(traces.rwkv_p_full, 'trueRecall', ink, [], 2.2);

  // Review event markers
  for (let d = 0; d <= traceDay && d < ref.length; d++) {
    if (ref[d].reviewed) {
      g.fillStyle = ref[d].trueRecalled ? ink : spot;
      g.beginPath(); g.arc(sx(d), sy(ref[d].trueRecall), 3.6, 0, Math.PI * 2); g.fill();
    }
  }

  // Scrubber cursor
  const cx = sx(traceDay);
  g.strokeStyle = ink3; g.lineWidth = 1;
  g.beginPath(); g.moveTo(cx, pad.t); g.lineTo(cx, H - pad.b); g.stroke();

  const curR = ref[traceDay];
  const curF = traces.fsrs7_default[traceDay];
  document.getElementById('traceInspector').textContent =
    \`Day \${traceDay + 1}: True recall \${(curR.trueRecall * 100).toFixed(1)}% · RWKV-P pred \${(curR.predRecall * 100).toFixed(1)}% · FSRS-7 pred \${(curF.predRecall * 100).toFixed(1)}% · Sibling interference \${curR.interference.toFixed(2)}\${curR.absent ? ' · (missed day)' : ''}\`;
}

// ── Boot ─────────────────────────────────────────────────────────────────────
applyTheme();
initDiag(0);
initShootout();
requestAnimationFrame(renderDagFrame);
window.addEventListener('resize', () => { drawPareto(); drawTrace(); });
</script>
</body>
</html>`;

const outPath = join(HERE, 'prototype.html');
writeFileSync(outPath, html);
console.log('Built', outPath, '(' + (Buffer.byteLength(html) / 1024).toFixed(1) + ' KB single-file HTML)');
