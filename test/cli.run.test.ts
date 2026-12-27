/** The `scry` command against a real Scry: signing in, adding, asking, the document, a whole session on a screen and in a pipe, and MCP over standard input. */
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { main } from '../src/cli/main.ts';
import { VERSION } from '../src/shared/agents.ts';
import { terminal } from './cli.terminal.ts';
import { everything, topics } from './everything.ts';
import { shelf } from './learn.db.ts';
import { world, type Person, type World } from './world.ts';

const DAY = 86_400_000, bin = fileURLToPath(new URL('../bin/scry', import.meta.url));
let w: World, p: Person, token: string, home: string;
beforeAll(async () => { w = await world(); p = await w.person('someone@example.test'); await everything(w.db, p.id, Date.now()); token = (await p.agent()).token; mkdirSync(join(homedir(), '.cache/tmp'), { recursive: true }); home = mkdtempSync(join(homedir(), '.cache/tmp/scry-cli-')); }, 60_000);
afterAll(async () => { await w.stop(); rmSync(home, { recursive: true, force: true }); });

/** A computer of its own for each name. */
const at = (name = 'desk'): Record<string, string> => ({ SCRY_URL: w.url, XDG_CONFIG_HOME: join(home, name, 'config'), XDG_STATE_HOME: join(home, name, 'state'), XDG_CACHE_HOME: join(home, name, 'cache') });
const run = async (args: string[], { input = '', env = {}, as = token }: { input?: string; env?: Record<string, string>; as?: string } = {}) => { const t = terminal({ input, env: { ...at(), ...(as ? { SCRY_TOKEN: as } : {}), ...env } }), exit = await main(args, t.io); return { exit, out: t.printed(), notes: t.notes() }; };
const json = async (args: string[], o: Parameters<typeof run>[1] = {}) => { const { exit, out } = await run([...args, '--json'], o); return { exit, said: JSON.parse(out) }; };

describe('for a script', () => {
  test('prints exactly what Scry answered, and a number for what went wrong', async () => {
    const { exit, said } = await json(['search', 'thunder']); expect(exit).toBe(0); expect(said.found[0]).toMatchObject({ kind: expect.any(String), id: expect.any(String) });
    expect(await json(['library'], { as: '' })).toMatchObject({ exit: 3, said: { error: { code: 'signed_out', fix: 'Run `scry login`.' } } });
    expect((await json(['idea', 'i_nothing000'])).exit).toBe(4); expect((await run(['idea', 'phlogiston'])).notes).toContain('You have no idea called “phlogiston”.'); expect((await run(['quizz'])).notes).toContain('Did you mean `scry study`?'); expect((await run(['know', '--limit', 'x'])).exit).toBe(2);
    expect(await json(['set_topic', 'storms', '--keep', '95%'], { as: (await p.agent(false)).token })).toMatchObject({ exit: 5, said: { error: { code: 'read_only' } } });
    expect(await run(['library'], { env: { SCRY_URL: 'http://localhost:9/', XDG_CACHE_HOME: join(home, 'none') } })).toMatchObject({ exit: 7, out: '', notes: expect.stringMatching(/^Scry does not answer at http:\/\/localhost:9\//) });
  });
  test('keeps a token to itself where anyone could listen', async () => { const { exit, notes } = await run(['library'], { env: { SCRY_URL: 'http://scry.example.test/' } }); expect(exit).toBe(5); expect(notes).toContain('your token stays here'); });
  test('is a program like any other', () => {
    const env = { PATH: process.env.PATH, HOME: home, ...at(), SCRY_TOKEN: token }, sh = (line: string) => spawnSync('/bin/sh', ['-c', line, bin], { env, encoding: 'utf8' });
    expect(sh('"$0" --version')).toMatchObject({ status: 0, stderr: '', stdout: `${VERSION}\n` });
    expect(sh('"$0" topic "how storms work" | head -n 1')).toMatchObject({ status: 0, stderr: '', stdout: 'How Storms Work\n' }); expect(sh('"$0" nonsense; echo $?').stdout).toBe('2\n');
  });
});

test('idea --practice lists ready prompts and the latest lesson without giving away an answer', async () => {
  const learner = await w.person(), agent = await learner.agent(), start = Date.now() - 180_000, put = shelf(w.db, learner.id, start);
  const id = await put.idea('i_practice', await put.topic('t_practice'), { claim: 'There are seventeen springs.' });
  const body = { kind: 'recall' as const, long: false, accept: ['seventeen'] };
  const args = ['idea', id, '--practice'], latest = start + 120_000, options = { as: agent.token };
  await put.question('q_compare', id, body, { prompt: 'Compare two ideas', origin: 'apart:' + id + ':i_other' });
  expect((await run(args, options)).out).toBe('No questions ready yet.\n');
  await put.question('q_springs', id, body, { prompt: 'How many springs?', answer: 'seventeen' });
  for (const at of [start, latest]) await learner.call('learned', { idea: id, at });
  expect((await json(args, options)).said.lastLessonAt).toBe(latest);
  const check = (out: string) => {
    expect(out).toContain('How many springs?');
    expect(out).toContain(new Date(latest).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }));
    expect(out).not.toMatch(/seventeen|Compare two ideas/);
  };
  check((await run(args, options)).out);
  await agent.call('study', {});
  const peek = [...args, '--peek'];
  expect((await json(peek, options)).said.waiting).toBe(true);
  check((await run(peek, options)).out);
});

test('every operation is there by its own name and says what it takes', async () => {
  const doc = (await (await fetch(w.url + 'openapi.json')).json()) as { paths: Record<string, { post: { operationId: string; summary: string } }> }, all = Object.values(doc.paths).map((x) => x.post); expect(all.length).toBeGreaterThan(40);
  for (const o of all) { const { exit, out, notes } = await run([o.operationId, '--help']); expect(exit, o.operationId + notes).toBe(0); expect(out).toMatch(/^\S.*\n/); expect(out).not.toMatch(/Unix ms|undefined|\[object/); for (const l of out.split('\n')) expect(l.length, l).toBeLessThanOrEqual(80); }
  const whole = (await run(['help', '--all'])).out; for (const o of all) expect(whole, o.operationId).toMatch(new RegExp(`^  ${o.operationId}\\b`, 'm')); expect((await run(['--help'])).out.split('\n').length).toBeLessThan(40);
});

test('letting a computer in takes a short code and one yes; the token stays in a file of one’s own', async () => {
  const env = at('fresh'), t = terminal({ env }), done = main(['login'], t.io), code = await (async () => { for (; ;) { const m = /user_code=(\w+)/.exec(t.notes()); if (m) return m[1]!; await new Promise((r) => setTimeout(r, 20)); } })();
  expect(t.notes()).toContain(`${code.slice(0, 4)} ${code.slice(4)}`); expect((await p.raw('api/auth/device?user_code=' + code)).status).toBe(200); expect((await p.raw('api/auth/device/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userCode: code }) })).status).toBe(200);
  expect(await done).toBe(0); expect(t.all()).toContain('Signed in as someone@example.test.'); expect(t.all() + t.notes()).not.toContain('scry_');
  const file = join(env.XDG_CONFIG_HOME!, 'scry/config.json'); expect(statSync(file).mode & 0o777).toBe(0o600); expect(statSync(join(file, '..')).mode & 0o777).toBe(0o700);
  // Remembered with the address, and for that address only.
  const { SCRY_URL: _, ...rest } = env, as = async (...args: string[]) => { const x = terminal({ env: rest, input: '' }); return { exit: await main(args, x.io), out: x.all(), notes: x.notes() }; }; expect((await as('library')).out).toContain('How Storms Work'); expect((await as('me')).out).toContain('someone@example.test');
  const heard: (string | undefined)[] = [], other = createServer((q, r) => { heard.push(q.headers.authorization); r.statusCode = 401; r.end('{"error":{"code":"signed_out","message":"No."}}'); }); await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  expect((await as('library', '--url', `http://127.0.0.1:${(other.address() as AddressInfo).port}`)).exit).toBe(3); expect(heard).toEqual([undefined]); other.close(); expect((await as('logout')).out).toContain('Signed out here.'); expect((await as('library', '--url', w.url)).exit).toBe(3); expect(readFileSync(file, 'utf8')).not.toContain('scry_');
}, 30_000);

describe('adding and changing', () => {
  test('words, a file and a pipe become topics, and one undo takes the last one back', async () => {
    const notes = join(home, 'tides.md'); writeFileSync(notes, '# Tides\n\nThe Moon pulls on the near side of the Earth more than on the far side.\n');
    const words = await run(['add', 'how tides work']); expect(words).toMatchObject({ exit: 0, notes: '' }); expect(words.out).toMatch(/^.*tides.*\n(  .+\n)+/i); expect(words.out).toMatch(/scry study asks you about (it|them), scry undo takes (it|them) back\n$/);
    const file = await json(['add', notes]); expect(file.exit).toBe(0); expect(file.said.topic).toMatch(/^t_/); const piped = await run(['add', '--no-wait'], { input: 'why the sea is salt\n' }); expect(piped.out).toMatch(/^Added “.*salt.*”\.\nIt is being made\./i);
    const has = async () => (await p.call('library', {})).topics.length; await w.settled(); const before = await has(); expect(await run(['undo'])).toMatchObject({ exit: 0, out: 'Undone.\n' }); expect(await has()).toBe(before - 1); await run(['undo']); expect(await has()).toBe(before - 2);
    expect(await run(['add'])).toMatchObject({ exit: 2, notes: 'Say what you want to know.\nscry add “how storms work”\n' });
  }, 30_000);
  test('things go by their names, and one that could be two is asked about', async () => {
    expect((await run(['set-topic', 'storms', '--keep', '95%'])).out).toMatch(/95%.*\nscry undo takes it back\n$/); expect((await p.call('topic', { id: 't_everything0' })).keep).toBe(0.95); await run(['undo']);
    const { exit, notes } = await run(['idea', 'line']); expect(exit).toBe(2); expect(notes).toMatch(/“line” could be “Line 1” \(i_line000000\), .*\nSay more of its name, or give the ID\./); expect((await run(['idea', 'sheet'])).out).toContain('Sheet lightning is ordinary lightning');
    expect((await run(['edit', 'sheet', '--claim', 'It is an ordinary flash behind a cloud.'])).exit).toBe(0); expect((await p.call('idea', { id: 'i_sheet00000' })).claim).toBe('It is an ordinary flash behind a cloud.'); await run(['undo']);
  });
  test('asking prints what is said, and goes on where it was', async () => {
    w.models.chat = (b) => (JSON.stringify(b.messages[0]?.content).includes('You are Scry.') ? { say: 'Light arrives almost at once.\n\nSound needs three seconds for each kilometre, so the gap between a flash and its thunder tells how far away it was.' } : undefined); w.models.decide = (id) => (id === 'want' ? 'ask' : undefined);
    expect((await run(['ask', 'why is thunder late?'])).out).toBe('Light arrives almost at once.\n\nSound needs three seconds for each kilometre, so the gap between a flash and\nits thunder tells how far away it was.\n'); const again = await json(['ask', '-c', 'why is thunder late?']); expect(again.said).toMatchObject({ say: expect.stringContaining('almost at once.\n\nSound'), did: [], thread: expect.stringMatching(/^k_/) });
    expect(again.said.thread).toBe((await json(['ask', '-c', 'why is thunder late?'])).said.thread); w.models.chat = w.models.decide = () => undefined;
  });
});

test('the document: pulled, edited by hand, planned, applied, and taken back', async () => {
  await w.settled(); const file = join(home, 'everything.md'), read = () => readFileSync(file, 'utf8'); expect((await run(['pull', file])).out).toMatch(/everything\.md: \d+ topics, \d+ ideas/); const before = read(); expect(before).toMatch(/^# How Storms Work \^t_everything0$/m);
  expect(await run(['plan', file])).toMatchObject({ exit: 0, out: 'Nothing to change\n' });
  writeFileSync(file, before.replace(/^- Sheet Lightning/m, '- Hail grows in layers\n  A hailstone freezes a new layer each time it is carried up.\n- [ ] Why some lightning never reaches the ground\n- Sheet Lightning'));
  const plan = await run(['plan', file]); expect(plan.out).toMatch(/^2 new\n\n\+ Add “Hail grows in layers”[^]*\+ Have Scry write about “Why some lightning/); expect(await run(['pull', file])).toMatchObject({ exit: 5, notes: expect.stringContaining('has edits that are not applied yet') });
  expect((await run(['apply', file])).out).toMatch(/Done\. scry undo takes it back\n.*has an ID on every line now\.\n$/); expect(read()).toMatch(/^- Hail grows in layers.* \^i_[0-9a-z]+$/m); await w.settled(); expect((await run(['plan', file])).out).toBe('Nothing to change\n');
  expect((await run(['undo'])).exit).toBe(0); expect((await run(['pull', '-'])).out.replace(/<!--.*-->/, '')).toBe(before.replace(/<!--.*-->/, ''));
  writeFileSync(file, 'Notes that were here first.\n'); expect((await run(['pull', file])).exit).toBe(5); expect(read()).toBe('Notes that were here first.\n'); expect((await run(['plan', join(home, 'nothing.md')])).notes).toMatch(/There is no .*nothing\.md here\./);
}, 30_000);

/** Some days on, when some of everything is due. */
const later = (days = 3) => ({ SCRY_NOW: String(Date.now() + days * DAY) }), questions = topics.flatMap((t) => t.ideas.flatMap((i) => i.questions)), alike = (q: (typeof questions)[number]) => questions.filter((o) => o.prompt === q.prompt && o.body.kind !== 'choose').length;
describe('a session', () => {
  test('from a pipe: a line for each answer, and plain text back', async () => {
    const { exit, out } = await run(['study', 'storms'], { env: later(), input: '?\nI have no idea\n\nice\n' }); expect(exit).toBe(0); expect(out).not.toMatch(/\x1b/); expect(out).toMatch(/^› I have no idea$/m); expect(out).toMatch(/^(Right|Close|Not yet)\.$/m); expect(out).toMatch(/\d answered, \d+ left today\. Run scry study to go on\.\n$/);
  });
  test('on a terminal that only prints: it waits after every lesson and every answer, and can be told that they were right', async () => {
    const me = await w.person('plain@example.test'), idea = (title: string, claim: string) => ({ title, claim, text: `${claim} That is all there is to it.`, why: '', questions: [{ rung: 3 as const, prompt: `What does ${title.toLowerCase()} do?`, answer: claim, why: '' }] });
    await me.call('write_topic', { title: 'Weather', ideas: [idea('Hail', 'It grows in layers.'), idea('Frost', 'It grows on clear nights.')] }); await w.settled(); w.models.decide = (id) => (/^p\d|^part/.test(id) ? 'no' : undefined);
    const t = terminal({ tty: true, env: { ...at('plain'), SCRY_TOKEN: (await me.agent()).token, TERM: 'dumb' } }); let over = false; const done = main(['study'], t.io).finally(() => { over = true; }), asked = () => t.printed().split('› ').length - 1;
    const said = async (text: string) => { const from = t.printed().length, n = asked(); t.type(text + '\n'); for (const end = Date.now() + 9000; !over && asked() === n && Date.now() < end;) await new Promise((r) => setTimeout(r, 10)); return t.printed().slice(from); };
    let now = await t.sees(/^›$/m), told = 0; expect(now).toMatch(/^Hail\n\nIt grows in layers\.[^]*\nEnter when you have it\. k if you know it already\.\n›$/);
    for (let n = 0; n < 12 && !over && !/ today\.$/m.test(now); n++) {
      if (/Enter when you have it/.test(now)) { now = await said(''); continue; } now = await said('it is made by birds'); expect(now).toMatch(/^Not yet\.\nYou said “it is made by birds”\n\n\S/m); if (told++) { now = await said(''); continue; }
      expect(now).toMatch(/Enter to go on\. r if you were right, b for /); expect(await said('huh')).toMatch(/Enter to go on\. r if you were right/); now = await said('r'); expect(now).toMatch(/^Right\.\n\n\S/m); expect(now).not.toContain('r if you were right'); expect(await said('l')).toMatch(/^[^›]{20,}\.\n› $/); now = await said('');
    }
    expect(told).toBeGreaterThan(1); t.end(); expect(await done).toBe(0); expect(t.printed()).not.toMatch(/\x1b\[(?![\d;]*m)/); w.models.decide = () => undefined;
  }, 40_000);
  test.each([[60, 26, 6], [120, 34, 6]])('on a screen of %i by %i: nothing is too wide, and no answer is there before its question', async (cols, rows, days) => {
    const env = { ...at(`screen${cols}`), SCRY_TOKEN: token, ...later(days) }, start = () => { const t = terminal({ tty: true, cols, rows, env }); return { t, done: main(['study'], t.io) }; }, met = new Set<string>(); let { t, done } = start(), left = false;
    // Reads the screen as a person would, and does the next thing it asks for.
    const TOLD = /(^|\s{4})(Right|Close|Not yet)\.\s*$/m, over = async (still: () => boolean) => { for (const end = Date.now() + 9000; still() && Date.now() < end;) await new Promise((r) => setTimeout(r, 10)); };
    for (let step = 0; step < 40; step++) {
      await over(() => !t.screen().trim() || !t.caret && !TOLD.test(t.screen()) && !/Press the number|Arrows move|Enter |(today|right now)\.$/m.test(t.screen())); const now = t.screen(); expect(t.lost).toBe(0);
      if (TOLD.test(now)) { t.type('\r'); await over(() => TOLD.test(t.screen())); continue; } if (/(today|right now)\.$/m.test(now)) break;
      const choices = /› Its number/.test(now), order = /Press the number/.test(now), map = /Arrows move/.test(now);
      if (t.caret || order || map) {
        const asked = now.split('\n').filter((l) => !/^\s*[●◐○] /.test(l)).join(' ').replace(/\s+/g, ' ');
        for (const q of questions) if (asked.includes(q.prompt) && (q.body.kind === 'choose') === choices) { met.add(q.body.kind); if (!['choose', 'order', 'place'].includes(q.body.kind) && alike(q) === 1) expect(t.all().replace(/\s+/g, ' '), q.prompt).not.toContain(q.answer); }
        // Leaves in the middle of an answer, once, and comes back to it.
        if (t.caret && !choices && !left) { t.type('something about ice'); await t.sees('something about ice'); t.type('\x03'); expect(await done).toBe(0); expect(t.all()).toMatch(/left today\. Run scry study to go on\./); expect(t.caret).toBe(true); left = true; ({ t, done } = start()); await t.sees('something about ice'); }
        t.type(order ? '4321\r' : map ? '\r' : choices ? '1\r' : ' and hail\r'); await t.sees(TOLD);
        // A number picks at once. An Enter after it, out of habit, does not take away what they are told.
        if (choices) { await new Promise((r) => setTimeout(r, 900)); expect(t.screen()).toMatch(TOLD); }
      } else { const seen = t.printed().length; t.type('\r'); await over(() => t.printed().length === seen); await new Promise((r) => setTimeout(r, 60)); }
    }
    t.type('\x03'); expect(await done).toBe(0); expect(left).toBe(true); expect(met.size, [...met].join()).toBeGreaterThan(1);
  }, 60_000);
});

test('MCP over standard input: one message a line, both generations, nothing else on the way out', async () => {
  const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } }, lines = [{ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }, { method: 'notifications/initialized' }, { id: 2, method: 'tools/list' }, { id: 'three', method: 'tools/call', params: { name: 'search', arguments: { q: 'Bogotá' }, ...meta } }, { id: 4, method: 'nope' }].map((m) => JSON.stringify({ jsonrpc: '2.0', ...m }));
  const { exit, out, notes } = await run(['mcp'], { input: [...lines, 'not json', ''].join('\n') }), said = out.trim().split('\n').map((l) => JSON.parse(l)), of = (id: unknown) => said.find((m) => m.id === id); expect([exit, notes, said.length]).toEqual([0, '', 5]);
  expect(of(1).result.protocolVersion).toBe('2025-06-18'); expect(of(2).result.tools.map((t: { name: string }) => t.name)).toContain('study'); expect(of('three').result.structuredContent.found[0].id).toBe('i_place00000'); expect(of(4).error.code).toBe(-32601); expect(of(null).error.code).toBe(-32700);
  const out2 = JSON.parse((await run(['mcp'], { input: lines[2]!, as: '' })).out); expect(out2).toMatchObject({ id: 2, error: { message: expect.stringContaining('Run `scry login` in a terminal') } });
});
