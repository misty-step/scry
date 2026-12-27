// Scry's engravings: one scene, drawn a moment further for every step of a lesson, by day and by night. intent/design/DESIGN.md, "Engraved lessons".
//   node scripts/scenes.mjs make <slug> [--only <words of a title>] [--spend 2]   draws what src/starters/scenes/<slug>.json asks for and is not in the work folder yet, checks it, and says what to look at. --cheap never asks the strong model
//   node scripts/scenes.mjs night <slug> [--only …]                                the same pictures by night, for those drawn and looked at
//   node scripts/scenes.mjs ship <slug>                                           web files and the topic itself, for every lesson that has all its pictures by day and by night. The others stay as they are. Look at every picture first, by day and by night.
//   node scripts/scenes.mjs eval [--judge <model>]                      how well the checks tell the pictures in test/scenes apart. Half a minute, two cents. Run it whenever a model or a prompt changes.
// To have one drawn again, delete it from the work folder (~/.cache/scry-scenes/<slug>). Every try is kept in its folder `tries`: a better one can be copied back. What a topic has cost in all is in its `spent.txt`.
import './key.mjs';
import { execFile } from 'node:child_process';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { asks, first, looks, next, night, PASS, weakest } from '../src/server/lesson/engraving.ts';
import { privacy, ROUTES } from '../src/server/models/routes.ts';
import { root } from './host.mjs';

const [what, slug = 'remember', ...args] = process.argv[2] === 'eval' ? ['eval', 'remember', ...process.argv.slice(3)] : process.argv.slice(2), option = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
if (!['make', 'night', 'ship', 'eval'].includes(what)) { console.error('node scripts/scenes.mjs make|night|ship <slug>, or eval'); process.exit(64); }
const CHEAP = ROUTES.engrave.model, STRONG = ROUTES.picture.model, JUDGE = option('--judge', ROUTES.look.model), LIMIT = Number(option('--spend', 2));
const work = join(homedir(), '.cache/scry-scenes', slug), briefs = JSON.parse(await readFile(join(root, `src/starters/scenes/${slug}.json`), 'utf8')), named = (title, n) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + n, there = (f) => access(f).then(() => true, () => false);
const magick = async (...a) => (await promisify(execFile)('magick', a, { encoding: 'buffer', maxBuffer: 1 << 26 })).stdout, small = (file, w = 640) => magick(file, '-resize', `${w}x${w}`, '-background', 'white', '-flatten', '-type', 'TrueColor', '-quality', '88', 'jpg:-');
// Some come on cream paper. In the app the page is the paper, so its colour becomes white.
const whiten = async (file) => { const paper = String(await magick(file, '-background', 'white', '-flatten', '-gravity', 'NorthWest', '-crop', '5%x5%+6+6', '+repage', '-resize', '1x1!', '-format', '%[fx:r*93] %[fx:g*93] %[fx:b*93]', 'info:')).split(' '); return ['-background', 'white', '-flatten', ...['R', 'G', 'B'].flatMap((c, k) => ['-channel', c, '-level', `0%,${Math.max(80, paper[k])}%`]), '+channel']; };
const seen = async (file) => magick(file, '-resize', '640x640', ...(await whiten(file)), '-type', 'TrueColor', '-quality', '88', 'jpg:-');
const shown = (b) => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + b.toString('base64') } }), style = await Promise.all([1, 2].map((n) => readFile(join(root, `src/web/public/starters/style-${n}.jpg`))));
// What is sent along to draw from. Not the second of the two: the cheap model's host takes an engraved heart for something it must refuse, and not one with people, who then turn up in every scene.
const like = [style[0], await readFile(join(root, 'test/scenes/good/mixed-practice-0.jpg'))];
let spent = 0;
async function post(path, body, ms) {
  if (spent > LIMIT) throw new Error(`stopped at $${LIMIT}`);
  const r = await fetch('https://openrouter.ai/api/v1/' + path, { method: 'POST', headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) }), j = await r.json();
  spent += j.usage?.cost ?? 0; if (!r.ok) throw new Error(j.error?.message ?? String(r.status)); return j;
}
/** What this run cost, and the topic so far. */
const bill = async () => { const f = join(work, 'spent.txt'), all = spent + Number((await there(f)) ? await readFile(f, 'utf8') : 0); await mkdir(work, { recursive: true }); await writeFile(f, all.toFixed(4)); return `$${spent.toFixed(2)}, $${all.toFixed(2)} for ${slug} in all`; };
const draw = async (model, prompt, from) => Buffer.from((await post('images', { model, prompt, aspect_ratio: '1:1', input_references: from.map(shown), provider: privacy(model) }, 90_000)).data[0].b64_json, 'base64');

async function check(s, image, before, model = JUDGE) {
  const { answers } = await post('decisions', { model, provider: privacy(model), state: looks(style.map(shown), shown(image), before && shown(before)), questions: asks(s, !!before) }, 25_000);
  const marks = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, v.noul])); return { ...weakest(marks), marks };
}

if (what === 'make') {
  const tries = join(work, 'tries'); await mkdir(tries, { recursive: true });
  await Promise.all(Object.entries(briefs).filter(([t]) => t.includes(option('--only', ''))).map(async ([title, steps]) => {
    for (const [n, s] of steps.entries()) {
      const file = join(work, named(title, n) + '.png'), before = n && !s.alone ? await small(join(work, named(title, s.from ?? n - 1) + '.png'), 1024) : null; if (await there(file)) continue;
      // `from` names the step a picture is drawn from when that is not the one before. `alone` draws it from nothing: a person carried over tends to push the next one out.
      // The strong model is asked once for a picture, however often this runs.
      let best = null; const had = await readdir(tries), strong = !args.includes('--cheap') && !had.includes(`${named(title, n)}-strong.png`);
      for (const model of [CHEAP, CHEAP, ...(strong ? [STRONG] : [])]) {
        try { const image = await draw(model, before ? next(s) : first(s), before ? [before, style[0]] : like); const kept = join(tries, `${named(title, n)}-${model === STRONG ? 'strong' : Date.now().toString(36)}.png`); await writeFile(kept, image); const c = await check(s, await seen(kept), before); if (!best || c.least > best.least) best = { ...c, image }; if (c.least >= PASS) break; } catch (e) { console.log(`${title}, step ${n + 1}: ${e.message}`); }
      }
      if (!best) return; await writeFile(file, best.image); console.log(`${best.least >= PASS ? 'passed    ' : 'LOOK AT IT'}  ${title}, step ${n + 1}${best.least >= PASS ? '' : `: ${best.worst} ${best.least.toFixed(2)}`}`);
    }
  }).map((x) => x.catch((e) => console.log(e.message))));
  console.log(`${await bill()}. Look at every picture in ${work}, then: node scripts/scenes.mjs night ${slug}`);
}

/** The night version of one picture, if it is not there yet. */
const darken = async (name, s) => { const dark = join(work, name + '-night.png'); if (!(await there(dark))) await writeFile(dark, await draw(CHEAP, night(s.night), [await small(join(work, name + '.png'), 1024)])); return dark; };
if (what === 'night') {
  // Four at a time: a call in flight holds back a quarter of a dollar of what the key may still spend.
  const jobs = Object.entries(briefs).filter(([t]) => t.includes(option('--only', ''))).flatMap(([t, steps]) => steps.map((s, n) => [named(t, n), s])); let at = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (at < jobs.length) { const [name, s] = jobs[at++]; if (await there(join(work, name + '.png'))) await darken(name, s).catch((e) => console.log(`${name}: ${e.message}`)); } }));
  console.log(`${await bill()}. Look at them, then: node scripts/scenes.mjs ship ${slug}`);
}

if (what === 'ship') {
  // Half a lesson is never shipped: one with a picture missing keeps what it had.
  const whole = {}; for (const [t, steps] of Object.entries(briefs)) if ((await Promise.all(steps.flatMap((_, n) => ['', '-night'].map((m) => there(join(work, named(t, n) + m + '.png')))))).every(Boolean)) whole[t] = steps; else console.log(`not finished: ${t}`);
  const out = join(root, 'src/web/public/starters', slug), jobs = Object.entries(whole).flatMap(([t, steps]) => steps.map((_, n) => named(t, n))); let at = 0; await mkdir(out, { recursive: true });
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (at < jobs.length) {
      const name = jobs[at++], day = join(work, name + '.png'), dark = join(work, name + '-night.png');
      const web = (from, to, level) => magick(from, '-resize', '900x900', ...level, '-quality', '66', '-define', 'webp:method=6', join(out, to + '.webp'));
      await web(day, name, await whiten(day)); await web(dark, name + '-night', ['-background', 'black', '-flatten', '-level', '7%,100%']);
    }
  }));
  const file = join(root, `src/starters/${slug}.json`), topic = JSON.parse(await readFile(file, 'utf8'));
  for (const i of topic.ideas) if (whole[i.title]) i.lessons = [{ kind: 'steps', steps: whole[i.title].map((s, n) => ({ say: s.say, scene: `starters/${slug}/${named(i.title, n)}`, ...(s.guess ? { guess: s.guess } : {}) })) }, ...(i.lessons ?? []).filter((l) => l.kind !== 'steps')];
  // A topic that is mostly engraved takes the engravings' red. One with a single scene keeps its own colour.
  if (Object.keys(whole).length * 2 >= topic.ideas.length) topic.ink = 'vermilion';
  await writeFile(file, JSON.stringify(topic, null, 1) + '\n'); console.log(`${jobs.length} pictures, by day and by night. ${await bill()}`);
}

if (what === 'eval') {
  const at = async (kind, name) => { const f = join(root, `test/scenes/${kind}/${name}.jpg`); return (await there(f)) ? seen(f) : null; }, all = Object.entries(briefs).flatMap(([t, steps]) => steps.map((s, n) => ({ s, name: named(t, n), before: n ? named(t, s.from ?? n - 1) : null }))), jobs = ['good', 'bad'].flatMap((kind) => all.map((x) => ({ ...x, kind }))), rows = []; let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (i < jobs.length) { const j = jobs[i++], image = await at(j.kind, j.name); if (!image) continue; try { rows.push({ ...j, ...(await check(j.s, image, j.before && (await at('good', j.before)))) }); } catch (e) { console.log(j.name, e.message); } } }));
  const good = rows.filter((r) => r.kind === 'good'), bad = rows.filter((r) => r.kind === 'bad'), line = (r) => `  ${r.kind === 'bad' ? 'let through ' : 'false alarm '} ${r.name}: ${r.worst} ${r.least.toFixed(2)}`;
  for (const r of [...bad.filter((r) => r.least >= PASS), ...good.filter((r) => r.least < PASS)]) console.log(line(r));
  if (args.includes('--marks')) for (const r of rows) console.log(r.kind, r.name, JSON.stringify(r.marks));
  for (const t of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) console.log(`  at ${t}: ${bad.filter((r) => r.least < t).length} of ${bad.length} bad caught, ${good.filter((r) => r.least >= t).length} of ${good.length} good passed`);
  console.log(`${JUDGE}: caught ${bad.filter((r) => r.least < PASS).length} of ${bad.length} bad pictures, passed ${good.filter((r) => r.least >= PASS).length} of ${good.length} good ones. $${spent.toFixed(3)}, ${(await readdir(join(root, 'test/scenes/bad'))).length + good.length} pictures`);
  if (bad.some((r) => r.least >= PASS)) process.exitCode = 1;
}
