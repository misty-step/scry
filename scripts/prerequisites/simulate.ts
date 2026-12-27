/** Two-day rehearsal against a fresh local Worker. The learner is FSRS, with no transfer between ideas. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from '../../src/cli/api.ts';
import { USUAL } from '../../src/server/learn/pace.ts';
import { dayOf, HOUR, recallAt, startOf } from '../../src/shared/memory.ts';
import type { Body, Reply } from '../../src/shared/types.ts';
import { shelf } from '../../test/learn.db.ts';
import { world } from '../../test/world.ts';
import { pilot, type Desk, type Pair } from './pilot.ts';
import { score } from './score.ts';

const seed = 20261227;
let state = seed;
function draw() {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  return state / 2 ** 32;
}

const tz = 'America/Chicago', start = Date.parse('2026-12-27T16:00:00Z');
const next = startOf(dayOf(start, tz) + 1, tz) + 6 * HOUR;
const recall: Body = { kind: 'recall', accept: [], long: false };
const w = await world({ ALLOWANCE_MICROS: '0' }), trials: Pair[] = [];
const prompts: Record<string, { prompt: string; answer: string }> = {};
const draws: Record<string, { probability: number; draw: number }> = {};
try {
  for (let group = 0; group < 6; group++) {
    w.clock(0);
    const person = await w.person(), agent = await person.agent(), put = shelf(w.db, person.id, start - HOUR);
    await person.call('set_prefs', { tz });
    const env = { SCRY_URL: w.url, SCRY_TOKEN: agent.token, SCRY_NOW: String(start) };
    const api = connect({ env, in: process.stdin, out: process.stdout, err: process.stderr });
    const pairs: Pair[] = [];
    let now = start;
    const advance = (ms: number) => { w.clock(now += ms); env.SCRY_NOW = String(now); };
    w.clock(now);
    const desk: Desk = {
      async ask(q) {
        const took = USUAL.ask(q.body.kind, q.rung);
        advance(took);
        const id = q.id.split('-')[0]!;
        assert.equal(q.prompt, prompts[q.id]?.prompt);
        const { memory } = await person.call('idea', { id });
        assert(memory);
        const probability = recallAt(memory, now), roll = draw();
        draws[q.id] = { probability, draw: roll };
        const reply: Reply = roll < probability ? { how: 'typed', text: prompts[q.id]!.answer } : { how: 'gave_up', text: '' };
        return { took, reply };
      },
      async read(_, kind) {
        const ms = kind === 'lesson' ? USUAL.learn('number') : USUAL.read;
        advance(ms);
        return ms;
      },
    };
    const run = () => pilot(api, desk, pairs, () => {}, () => draw() < 0.5);
    for (let k = 0; k < 5; k++) {
      const n = group * 5 + k, topic = await put.topic('pair' + n), targets: string[] = [];
      for (let side = 0; side < 2; side++) {
        const index = 2 * n + side, x = 12 + index, divisor = 2 + n % 6, add = 3 + n % 7;
        const needs = await put.idea('base' + index, topic, { kind: 'number', taught: start - HOUR });
        const target = await put.idea('target' + index, topic, { kind: 'number', taught: start - HOUR });
        targets.push(target);
        await w.db.prepare("INSERT INTO link(owner,a,b,how,created_at) VALUES(?,?,?,'needs',?)").bind(person.id, target, needs, start - HOUR).run();
        const question = async (id: string, name: string, rung: number, prompt: string, answer: number) => {
          const key = id + '-' + name;
          prompts[key] = { prompt, answer: String(answer) };
          await put.question(key, id, recall, { rung, ...prompts[key]! });
        };
        await question(needs, 'base', 3, 'What is ' + x * divisor + ' divided by ' + divisor + '?', x);
        await question(target, 'probe', 3, 'Solve for y. ' + divisor + '(y − ' + add + ') = ' + x * divisor, x + add);
        await question(target, 'retry', 2, 'Divide both sides first. If ' + divisor + '(y − ' + add + ') = ' + x * divisor + ', what is y?', x + add);
        advance(1000);
        await person.call('answer', { question: needs + '-base', reply: { text: String(x) } });
      }
      for (const suffix of ['probe', 'retry']) for (const id of targets) {
        advance(1000);
        const attempt = await person.call('answer', { question: id + '-' + suffix, reply: { how: 'gave_up' } });
        assert.equal(attempt.outcome, 'miss');
      }
      // Half the pairs have Scry's second explanation available. Both arms get it.
      if (n % 2) for (const id of targets) {
        advance(1000);
        const body = { kind: 'steps', steps: [{ say: 'Divide both sides by the number outside the parentheses. Then undo the subtraction.' }] };
        await w.db.prepare("INSERT INTO lesson(id,owner,idea,purpose,kind,body,created_at) VALUES(?,?,?,'help','steps',?,?)").bind('help' + id, person.id, id, JSON.stringify(body), now).run();
      }
      advance(1000);
      const pair = await run();
      assert(pair, 'no match for ' + topic);
      assert.equal(!!pair.standard.lessonMs, !!(n % 2));
      assert(pair.prerequisite.extra && !pair.standard.extra);
    }
    advance(next - now);
    await run();
    // Replace opaque, randomly generated server receipts with reproducible labels after all lookups.
    for (const pair of pairs) for (const t of [pair.standard, pair.prerequisite]) {
      t.miss = t.target + '-miss2';
      t.retry!.id = t.target + '-third';
      t.tomorrow!.id = t.target + '-next';
      if (t.extra) t.extra.id = t.needs + '-extra';
    }
    trials.push(...pairs);
  }
  await w.settled();
} finally { await w.stop(); }

const result = score(trials, 'simulation');
assert.equal(result.n, 30);
assert(result.metrics);
const { standard, prerequisite, recallPP, addedMs } = result.metrics;
// Bootstrap the paired differences, resampling whole pairs, never the two arms independently.
const diffs = trials.map((p) => Number(p.prerequisite.tomorrow!.outcome === 'right') - Number(p.standard.tomorrow!.outcome === 'right'));
const samples = Array.from({ length: 10_000 }, () => 100 * diffs.reduce((sum) => sum + diffs[Math.floor(draw() * diffs.length)]!, 0) / diffs.length).sort((a, b) => a - b);
const run = {
  id: 'scry-prerequisites', name: 'One prerequisite before retry (simulation)', scope: 'Scry', group: 'Project',
  date: '2026-12-27', config: 'FSRS-7 · no transfer · 30 synthetic pairs', metric: 'Next-day unaided recall change',
  score: recallPP, unit: ' pp', ci: [samples[250], samples[9749]], usd: 0, tokens: 0, verdict: 'Needs more runs',
  source: 'job-06hbhfe5njoujg70',
  takeaway: `Simulated recall went from ${standard.right}/30 to ${prerequisite.right}/30. Median study time grew by ${addedMs / 1000}s. No human pairs. Rollout off.`,
  note: 'Six synthetic learners, five pairs each. Randomized within topic, same prior repetitions, rung, kind and help availability. First free response on the next Scry day, only right counts. Time includes explanation, questions and feedback through retry. Paired bootstrap 95% interval describes this simulation only. FSRS cannot model cross-idea learning.',
  evidence: {
    source: 'simulation', seed, command: 'node scripts/prerequisites/simulate.ts', result,
    live: { optedIn: 0, completePairs: 0, rollout: false, requiredPairs: 30, minimumRecallPP: 10, exclusiveAddedMs: 30000 },
    setup: 'Previously taught arithmetic. Each base answered correctly, each target given up on twice (probe, retry). Scry default pace for answering, reading and lessons. Stubs, model allowance zero.',
    trials: trials.map((t, i) => ({ learner: 1 + Math.floor(i / 5), ...t })), prompts, draws,
  },
};
const file = new URL('../../evals/ledger/runs.json', import.meta.url);
const ledger = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { schema: 'studio-evals/v1', runs: [] };
assert.equal(ledger.schema, 'studio-evals/v1');
const index = ledger.runs.findIndex((r: typeof run) => r.id === run.id && r.date === run.date && r.config === run.config);
ledger.runs[index < 0 ? ledger.runs.length : index] = run;
writeFileSync(file, JSON.stringify(ledger, null, 2) + '\n');
console.log(run.takeaway, result.metrics);
