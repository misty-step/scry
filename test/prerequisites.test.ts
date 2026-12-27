import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { pilot, type Desk, type Pair, type Trial } from '../scripts/prerequisites/pilot.ts';
import { pilotLedger, score } from '../scripts/prerequisites/score.ts';
import { connect } from '../src/cli/api.ts';
import { dayOf, nextDay } from '../src/shared/memory.ts';
import type { Body } from '../src/shared/types.ts';
import { shelf } from './learn.db.ts';
import { world } from './world.ts';

const tz = 'America/Chicago', start = Date.parse('2026-03-07T17:00:00Z');
const tomorrow = nextDay(start, tz);

async function terminalPilot(env: Record<string, string>) {
  const home = mkdtempSync(join(tmpdir(), 'scry-pilot-'));
  try {
    // Let readline handle a real Ctrl+C keystroke on the child's pipes.
    const tty = 'process.stdin.isTTY = process.stdout.isTTY = true; import("./scripts/prerequisites/run.ts")';
    const child = spawn(process.execPath, ['-e', tty, 'pilot', '--opt-in'], { env: { HOME: home, ...env }, timeout: 10_000 });
    let out = '', err = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { err += chunk; });
    child.stdout.setEncoding('utf8').on('data', chunk => {
      out += chunk;
      if (chunk.includes('› ')) child.stdin.write('unfinished\x03');
    });
    const [exit] = await once(child, 'close');
    return { exit, out, err };
  } finally { rmSync(home, { recursive: true, force: true }); }
}

test('the pilot gives a next step when signed out or offline without printing a stack or private address', async () => {
  const signedOut = await terminalPilot({});
  expect(signedOut).toEqual({ exit: 3, out: '', err: 'This computer is not signed in to Scry.\nRun `scry login`.\n' });
  const offline = await terminalPilot({ SCRY_URL: 'http://127.0.0.1:9/private', SCRY_TOKEN: 'test' });
  expect(offline).toMatchObject({ exit: 7, out: '', err: expect.stringMatching(/^Could not reach Scry\.\nStart it with .*\n$/) });
});

test('one question from a learned dependency, standard retry on both targets, then the first unaided recall after the clock change', async () => {
  const w = await world({ ALLOWANCE_MICROS: '0' });
  try {
    const p = await w.person(), put = shelf(w.db, p.id, start - 1000), { token } = await p.agent();
    const env = { SCRY_URL: w.url, SCRY_TOKEN: token, SCRY_NOW: String(start) };
    const api = connect({ env, in: process.stdin, out: process.stdout, err: process.stderr });
    // The local worker uses the terminal's zone unless a learner has chosen one.
    await p.call('set_prefs', { tz });
    const topic = await put.topic('math');
    const body: Body = { kind: 'recall', accept: [], long: false };
    const give = (question: string, right = false) => p.call('answer', { question, reply: right ? { text: 'yes' } : { how: 'gave_up' } });
    w.clock(start);
    for (const id of ['a', 'b']) {
      const base = id + 'Base';
      for (const name of [id, base]) {
        await put.idea(name, topic, { taught: start - 500, kind: 'number' });
        await put.question(name + 'Recall', name, body);
      }
      await put.question(id + 'Easy', id, body, { rung: 2 });
      await put.question(id + 'Bad', base, body);
      await w.db.prepare("UPDATE question SET state='doubted' WHERE id=?").bind(id + 'Bad').run();
      await put.question(id + 'Apart', base, body, { origin: 'apart:' + base + ':' + id });
      await put.question(id + 'Both', base, body, { parts: [{ says: 'yes', core: true, idea: id }] });
      await w.db.prepare("INSERT INTO link(owner,a,b,how,created_at) VALUES(?,?,?,'needs',?)").bind(p.id, id, base, start).run();
      await give(base + 'Recall', true);
      await give(id + 'Recall');
    }
    const pairs: Pair[] = [], asked: string[] = [];
    const desk: Desk = {
      async ask(q) { asked.push(q.id); return { reply: { how: 'gave_up', text: '' }, took: 5000 }; },
      async read() { return 2000; },
    };
    const run = () => pilot(api, desk, pairs, () => {}, () => false);
    await run();
    expect(pairs).toEqual([]);
    await give('aEasy');
    await run();
    expect(pairs).toEqual([]);
    await give('bEasy');
    const normal = (await p.call('study', {})).steps;
    expect(normal.map((s) => s.because)).toEqual(['easier', 'easier']);
    expect((await p.call('idea', { id: 'aBase', practice: true })).questions.map((q) => q.id)).toEqual(['aBaseRecall']);
    await expect((await w.person()).call('idea', { id: 'aBase', practice: true })).rejects.toMatchObject({ code: 'not_found' });
    await api.call('study', {});
    const hidden = await api.call<{ questions: { answer: string }[] }>('idea', { id: 'a', practice: true });
    expect(hidden.questions.every((q) => !q.answer)).toBe(true);
    // Stopping at the first prompt leaves both retries available.
    expect(await terminalPilot(env)).toMatchObject({ exit: 130, err: '\nPilot stopped.\n' });
    const pair = await run();
    expect(pair).toBeDefined();
    const { standard, prerequisite } = pair!;
    expect(asked).toEqual([prerequisite.needs + 'Recall', prerequisite.target + 'Easy', standard.target + 'Easy']);
    expect(prerequisite.retry?.outcome).toBe('miss');
    expect((await p.call('idea', { id: prerequisite.target })).memory?.misses).toBe(3);
    await run();
    expect(asked).toHaveLength(3);
    w.clock(tomorrow + 60000);
    env.SCRY_NOW = String(tomorrow + 60000);
    await run();
    await run();
    expect(asked.slice(3)).toEqual([prerequisite.probe, standard.probe]);
    expect(score(pairs, 'pilot')).toMatchObject({ n: 1, keep: false, metrics: { addedMs: 7000 } });
  } finally { await w.stop(); }
}, 60_000);

function sample(n: number, extra: number): Pair {
  const arm = (target: string, right: boolean): Trial => ({
    target, misses: [start - 2000, start - 1000], needs: target + 'base', miss: target + '2', probe: target + 'recall',
    retry: { question: target + 'easy', id: target + '3', at: start + 60000, outcome: 'right', ms: 5000 },
    tomorrow: { question: target + 'recall', id: target + '4', at: tomorrow, outcome: right ? 'right' : 'close', ms: 5000 },
  });
  const prerequisite = arm('p' + n, n < 18);
  prerequisite.extra = { question: 'base' + n, id: 'extra' + n, at: start, outcome: 'miss', ms: extra };
  return { day: dayOf(start, tz), tz, match: 'math', topic: 'math', first: 'standard', standard: arm('s' + n, n < 15), prerequisite };
}

test('exactly three additional right answers qualify, exactly thirty seconds does not, simulations never ship', () => {
  const pairs = Array.from({ length: 30 }, (_, n) => sample(n, 29999));
  expect(score(pairs, 'pilot')).toMatchObject({ n: 30, keep: true, metrics: { recallPP: 10, addedMs: 29999 } });
  expect(score(pairs, 'simulation').keep).toBe(false);
  expect(pilotLedger(pairs)).toMatchObject({ schema: 'studio-evals/v1', runs: [{ verdict: 'Keep', score: 10 }] });
  expect(pilotLedger(pairs.slice(0, 29))).toBeNull();
  expect(score(pairs.slice(0, 29), 'pilot').keep).toBe(false);
  expect(score(pairs.map((_, n) => sample(n, 30000)), 'pilot').keep).toBe(false);
  pairs[17]!.prerequisite.tomorrow!.outcome = 'close';
  expect(score(pairs, 'pilot').keep).toBe(false);
  expect(pilotLedger(pairs)?.runs[0]?.verdict).toBe('Cut');
  pairs[17]!.prerequisite.tomorrow!.at = tomorrow - 1;
  expect(score(pairs, 'pilot').n).toBe(29);
  pairs[17] = sample(17, 1000);
  pairs[17]!.standard.tomorrow!.question = 'choice';
  expect(score(pairs, 'pilot').n).toBe(29);
  pairs[17] = pairs[0]!;
  expect(score(pairs, 'pilot').n).toBe(29);
});

test('the checked-in ledger is a replayable 30-pair rehearsal, kept separate from human evidence', async () => {
  const { readFileSync } = await import('node:fs');
  const ledger = JSON.parse(readFileSync(new URL('../evals/ledger/runs.json', import.meta.url), 'utf8'));
  expect(ledger.schema).toBe('studio-evals/v1');
  const run = ledger.runs.find((r: { id: string }) => r.id === 'scry-prerequisites');
  const { trials, draws, prompts, result, live, source } = run.pilot;
  expect(source).toBe('simulation');
  expect(live).toMatchObject({ completePairs: 0, rollout: false });
  expect(run.verdict).toBe('Needs more runs');
  expect(trials).toHaveLength(30);
  expect(score(trials, source)).toEqual(result);
  expect(result.n).toBe(30);
  expect(run.score).toBe(result.metrics.recallPP);
  for (const pair of trials as Pair[]) {
    expect(!!pair.standard.lessonMs).toBe(!!pair.prerequisite.lessonMs);
    for (const t of [pair.standard, pair.prerequisite]) {
      for (const attempt of [t.extra, t.retry, t.tomorrow]) {
        if (!attempt) continue;
        const { probability, draw } = draws[attempt.question];
        expect(attempt.outcome).toBe(draw < probability ? 'right' : 'miss');
        expect(prompts[attempt.question].prompt).toBeTruthy();
      }
    }
  }
});
