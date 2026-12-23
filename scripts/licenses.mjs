// node scripts/licenses.mjs
// Writes src/web/public/licenses.txt: whose work ships inside Scry, and on what terms. Run it after changing `dependencies`. What a package lists as optional, or only names as a peer, is not shipped and not listed.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './host.mjs';

const read = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')), own = read(root), seen = new Map(), same = new Map();
/** Where Node would find it, starting from the package that asks. */
const find = (name, from) => { for (let at = from; ; at = join(at, '..')) { const dir = join(at, 'node_modules', name); if (existsSync(join(dir, 'package.json'))) return dir; if (at === '/' || at === join(at, '..')) return null; } };
/** Packages that name a licence and leave its text out. */
const TEXT = {
  Unlicense: 'This is free and unencumbered software released into the public domain. See https://unlicense.org',
  MIT: readFileSync(join(root, 'LICENSE'), 'utf8').replace(/^Copyright.*\n\n?/m, '').trim(),
};
function visit(name, from) {
  const dir = find(name, from); if (!dir) throw new Error(`${name} is not installed. Run npm install first.`);
  const p = read(dir), key = `${p.name} ${p.version}`; if (seen.has(key)) return;
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f)), terms = typeof p.license === 'string' ? p.license : p.license?.type ?? 'unknown', by = typeof p.author === 'string' ? p.author.replace(/\s*[<(].*$/, '') : p.author?.name;
  const text = file ? readFileSync(join(dir, file), 'utf8').replace(/\r/g, '').trim() : TEXT[terms] && [by && `By ${by}.`, TEXT[terms]].filter(Boolean).join('\n\n');
  if (!text) throw new Error(`${key} (${terms}) says nothing about its licence. Look it up and add its text here.`);
  // Nine cuts of two typefaces come with the same licence nine times over; only who made them differs.
  const [, whose, rest] = terms === 'OFL-1.1' ? /^(Copyright[^\n]*)\n+([^]*)$/.exec(text) : [, '', text];
  seen.set(key, terms); same.set(rest, [...(same.get(rest) ?? []), `${key} (${terms})${whose && `. ${/^.*?\(http[^)]*\)/.exec(whose)[0]}`}`]);
  for (const next of Object.keys(p.dependencies ?? {})) if (!next.startsWith('@types/')) visit(next, dir);
}
for (const name of Object.keys(own.dependencies)) visit(name, root);
// Compiled into binding-wasm32-wasip1, whose own licence speaks only of the wrapping.
const bsd = [...same.keys()].find((t) => /Redistribution and use in source and binary forms/.test(t) && t.match(/^Copyright/gm)?.length === 1); if (!bsd) throw new Error('fsrs-rs needs the text of the BSD 3-Clause License. Add it here.');
same.set(bsd.replace(/^.*Copyright.*$/m, 'Copyright (c) 2023, Open Spaced Repetition'), ['fsrs-rs (BSD-3-Clause)']);

const line = '-'.repeat(80);
writeFileSync(join(root, 'src/web/public/licenses.txt'), `Scry is made by Misty Step and is free under the MIT License. It contains the work of others, listed here with their terms.

Maps
Outlines of countries: Natural Earth, public domain, as packaged by world-atlas.
Outlines of US states: US Census Bureau, public domain, as packaged by us-atlas.

Quotations
The topics that ship with Scry quote short passages as evidence. Each stands beside the name of its source and a link to it, and belongs to its authors. Those from Wikipedia and Wiktionary are under the Creative Commons Attribution-ShareAlike License 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), and those from Dickinson College Commentaries under the Creative Commons Attribution-ShareAlike License. Some are cut from longer sentences. The MIT License does not cover them.

Type
Geist, Geist Mono and Redaction, under the SIL Open Font License 1.1, below. So are the letters KaTeX sets formulas in: Copyright (c) 2009-2010 Design Science, Inc., Copyright (c) 2014-2018 Khan Academy, with Reserved Font Names beginning KaTeX_.

Memory
The compiled part that learns how each person remembers is built from fsrs-rs, by Open Spaced Repetition (https://github.com/open-spaced-repetition/fsrs-rs), under the BSD 3-Clause License, below.

${[...same].map(([text, who]) => `${line}\n${who.sort().join('\n')}\n${line}\n\n${text}\n`).join('\n')}`);
const kinds = Object.entries(Object.groupBy(seen.values(), (t) => t)).map(([t, l]) => `${l.length} ${t}`); console.log(`${seen.size} packages: ${kinds.join(', ')}`);
