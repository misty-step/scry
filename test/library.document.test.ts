/** The declaration as text and as a comparison, without a server: what is printed always reads back as itself, and an edit is exactly the edit. */
import { describe, expect, test } from 'vitest';
import { arrange, compare, stayed, type Now, type Plan, type Pulled } from '../src/server/library/compare.ts';
import { foot, isoDay, noon, parse, print, readDate, type Shown } from '../src/server/library/document.ts';

const NOW = Date.UTC(2026, 11, 22, 18), TZ = 'America/Chicago';
/** The same numbers every run, so a failure can be found again. */
function dice(seed: number) { let a = seed; const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { chance: next, upTo: (n: number) => Math.floor(next() * n), of: <T>(l: readonly T[]) => l[Math.floor(next() * l.length)]! }; }
type Dice = ReturnType<typeof dice>;

/** Things people and imports really put into titles, and things that look like the document’s own marks. */
const NASTY = ['- a dash', '# a hash', '## two', '^t_abc', 'ends ^i_3f9x2abc7d', '· strong', 'known · fading', '[ ] a box', '[x] done', '1. first', '12) twelve', '1984', '1984.', 'keep: 95%', 'by: tomorrow', 'state: paused', '<!-- note -->', '-->', '---', '***', '\\', '\\\\ two', 'ends in \\', 'a\\', '* star', '+ plus', '+', '-', '#', '“quoted”', 'C++', 'C#', '#hashtag', '日本語の題', 'مرحبا', '👩‍🚀 emoji', 'a\nb', 'a\r\nb\n\nc', '  spaces   inside  ', '\ttab', 'x'.repeat(120), '`code`', '**bold**', '$x^2$', 'a | b', '> quote', '(d_0123456789)', '___', '   ', '- [ ] - [ ] nested', '\\- escaped', '\\# escaped', '1\\. odd', 'a · b · strong', '\u00a0nbsp\u00a0', 'e\u0301 combining'];
const WORDS = 'storm ice charge air heat sound cloud tall quiet river stone light seven under north word glass'.split(' ');
const words = (d: Dice) => (d.chance() < 0.35 ? d.of(NASTY) : Array.from({ length: 1 + d.upTo(5) }, () => d.of(WORDS)).join(' ') + (d.chance() < 0.15 ? ' ' + d.of(NASTY) : ''));
let serial = 0; const id = (kind: string) => `${kind}_${(serial++).toString(36).padStart(10, '0')}`;
const library = (d: Dice): Shown[] => Array.from({ length: d.upTo(5) }, () => { const verse = d.chance() < 0.2; let section = ''; return {
  id: id('t'), title: words(d), about: d.chance() < 0.5 ? words(d) : '', keep: d.of([0.8, 0.9, 0.95, 0.925, 0.5]), by: d.chance() < 0.3 ? NOW + d.upTo(900) * 86_400_000 : 0, state: d.of(['learning', 'learning', 'queued', 'paused', 'making', 'failed'] as const), kind: verse ? 'text' as const : 'subject' as const,
  ideas: Array.from({ length: d.upTo(9) }, () => { if (d.chance() < 0.25) section = d.chance() < 0.3 ? '' : words(d); return { id: id('i'), title: words(d), claim: d.chance() < 0.08 ? '' : words(d) + (d.chance() < 0.2 ? '\n' + words(d) : ''), kind: verse ? 'line' as const : 'concept' as const, section, ...(d.chance() < 0.4 ? { strength: d.of(['strong', 'fading', 'nearly gone']) } : {}) }; }),
}; });
const nowOf = (l: Shown[], more: Partial<Record<string, boolean>> = {}): Now => ({
  topics: l.map((t, position) => ({ id: t.id, kind: t.kind, state: t.state, position, wish: '', archived: !!more[t.id], title: t.title })),
  ideas: l.flatMap((t) => t.ideas.map((i, position) => ({ id: i.id, topic: t.id, kind: i.kind, position, archived: !!more[i.id], title: i.title }))), doc: parse(print(l, TZ), NOW, TZ),
});
const pull = (l: Shown[]): Pulled => ({ doc: parse(print(l, TZ), NOW, TZ), scope: '' });
const against = (text: string, now: Now, base: Pulled | null): Plan => compare(parse(text, NOW, TZ), now, base, () => false, TZ);
const said = (p: Plan) => [...p.changes.map((c) => c.say), ...p.problems.map((x) => `! ${x.line}: ${x.say}`)];

describe('printing and reading', () => {
  test('any library reads back as itself, and leaving it alone changes nothing', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const d = dice(seed), l = library(d), text = print(l, TZ, foot('Everything', NOW, TZ, 'd_0123456789')), doc = parse(text, NOW, TZ);
      expect(doc.problems, text).toEqual([]); expect(doc.stamp).toBe('d_0123456789');
      expect(doc.topics.map((t) => [t.id, t.ideas.map((i) => i.id)]), text).toEqual(l.map((t) => [t.id, t.ideas.map((i) => i.id)]));
      // Words come back as they were, give or take spaces.
      const one = (s: string) => s.replace(/\s+/g, ' ').trim();
      doc.topics.forEach((t, n) => { expect(t.title, text).toBe(one(l[n]!.title)); expect(t.about ?? '', text).toBe(one(l[n]!.about)); t.ideas.forEach((i, k) => { const was = l[n]!.ideas[k]!; expect(i.title, text).toBe(one(was.kind === 'line' ? was.claim : was.title)); expect(i.section, text).toBe(one(was.section)); if (was.kind !== 'line') expect(i.claim, text).toBe(was.claim.split(/\r\n|\r|\n/).map(one).filter(Boolean).join('\n')); }); });
      expect(said(against(text, nowOf(l), pull(l))), text).toEqual([]);
      // Without its last line it is only a piece of a library, and still says nothing new.
      expect(said(against(text.replace(/<!--(?!.*note).*d_0123456789.*-->/, ''), nowOf(l), null)), text).toEqual([]);
    }
  });

  test('whatever happened since the pull, a document nobody edited changes nothing', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const d = dice(seed * 7), l = library(d), text = print(l, TZ, foot('Everything', NOW, TZ, 'd_0123456789')), base = pull(l), away: Record<string, boolean> = {};
      const later = structuredClone(l).filter(() => d.chance() > 0.1);
      for (const t of later) { if (d.chance() < 0.3) t.title = words(d); if (d.chance() < 0.3) { t.keep = 0.8; t.by = 0; t.state = 'paused'; t.about = 'new'; } if (d.chance() < 0.1) away[t.id] = true; t.ideas = t.ideas.filter(() => d.chance() > 0.1); for (const i of t.ideas) { if (d.chance() < 0.3) i.claim = words(d); if (d.chance() < 0.2) i.title = words(d); if (d.chance() < 0.2) i.section = words(d); if (d.chance() < 0.1) away[i.id] = true; } if (d.chance() < 0.3) t.ideas.reverse(); if (d.chance() < 0.3) t.ideas.push({ id: id('i'), title: 'Added since', claim: 'By someone else.', kind: 'concept', section: '' }); }
      const from = later[0], to = later[1]; if (from && to && from.kind === to.kind && from.ideas.length && d.chance() < 0.5) to.ideas.push(from.ideas.pop()!); if (d.chance() < 0.3) later.reverse();
      expect(said(against(text, nowOf(later, away), base)), text).toEqual([]);
    }
  });

  test('sentences left out for whoever is about to ask them change nothing, and cannot be changed unseen', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const d = dice(seed * 13), l = library(d), shy = l.map((t) => ({ ...t, ideas: t.ideas.map((i) => (d.chance() < 0.4 ? { ...i, hidden: true } : i)) })), text = print(shy, TZ, foot('Everything', NOW, TZ, 'd_0123456789')), base = { doc: parse(text, NOW, TZ), scope: '' };
      expect(said(against(text, nowOf(l), base)), text).toEqual([]); expect(said(against(text.replace(/<!--(?!.*note).*d_0123456789.*-->/, ''), nowOf(l), null)), text).toEqual([]);
    }
    const shy = print(STORMS.map((t) => ({ ...t, ideas: t.ideas.map((i) => (['i_thunder', 'i_line1'].includes(i.id) ? { ...i, hidden: true } : i)) })), TZ), base = { doc: parse(shy, NOW, TZ), scope: '' };
    expect(shy).toContain('- Thunder is air expanding · to be asked today ^i_thunder\n\n'); expect(shy).toContain('- Line 2 · to be asked today ^i_line1\n'); expect(shy).not.toContain('faster than sound');
    for (const b of [base, null]) {
      const p = against(shy.replace('^i_thunder\n', '^i_thunder\n  My own guess.\n').replace('- Thunder is air expanding', '- Why thunder').replace('- Line 2', '- My own line'), nowOf(STORMS), b); expect(p.changes.map((c) => c.say)).toEqual(['Rename “Thunder is air expanding” to “Why thunder”']);
      expect(p.problems.map((x) => x.say).join()).toContain('What “Thunder is air expanding” says was left out'); expect(p.problems.map((x) => x.say).join()).not.toContain('faster than sound');
    }
  });

  test('dates as people write them', () => {
    for (const [given, day] of [['1 March 2027', '2027-03-01'], ['March 1, 2027', '2027-03-01'], ['1st of march 2027', '2027-03-01'], ['2027-3-1', '2027-03-01'], ['Mar 2027', '2027-03-01'], ['1 March', '2027-03-01'], ['31 December', '2026-12-31'], ['29 Feb', '2028-02-29'], ['31 April 2027', null], ['soon', null], ['12/03/2027', null], ['March', null]] as const) expect(readDate(given, NOW, TZ), given).toBe(day);
    for (const tz of ['America/Chicago', 'Pacific/Kiritimati', 'Pacific/Niue', 'Asia/Kathmandu', 'UTC', '']) for (let n = 0; n < 400; n += 3) { const day = isoDay(NOW + n * 86_400_000, tz); expect(isoDay(noon(day, tz), tz)).toBe(day); }
  });
});

const STORMS: Shown[] = [
  { id: 't_storms', title: 'How storms work', about: 'Explain thunder.', keep: 0.95, by: noon('2027-03-01', TZ), state: 'learning', kind: 'subject', ideas: [
    { id: 'i_charge', title: 'Colliding ice', claim: 'Ice rubbing on hail charges the cloud.', kind: 'concept', section: 'Inside', strength: 'strong' }, { id: 'i_thunder', title: 'Thunder is air expanding', claim: 'Lightning heats the air so fast that it expands faster than sound.', kind: 'concept', section: 'Inside' },
    { id: 'i_count', title: 'Counting the distance', claim: 'Three seconds is a kilometre.', kind: 'number', section: 'Outside' }, { id: 'i_sheet', title: 'Sheet lightning', claim: 'Ordinary lightning behind a cloud.', kind: 'concept', section: 'Outside' }] },
  { id: 't_poem', title: 'Ozymandias', about: '', keep: 0.9, by: 0, state: 'queued', kind: 'text', ideas: ['I met a traveller from an antique land,', 'Who said—“Two vast and trunkless legs of stone', 'Stand in the desert.'].map((claim, n) => ({ id: 'i_line' + n, title: 'Line ' + (n + 1), claim, kind: 'line' as const, section: '' })) },
];
const WHOLE = print(STORMS, TZ, foot('Everything', NOW, TZ, 'd_0123456789'));
const edit = (...swaps: [string, string][]) => swaps.reduce((s, [a, b]) => { if (!s.includes(a)) throw new Error('no ' + a); return s.replace(a, b); }, WHOLE);
const plan = (text: string) => against(text, nowOf(STORMS), pull(STORMS));

describe('an edit is a sentence', () => {
  test('it looks like something a person would keep', () => expect(WHOLE).toBe(`# How storms work ^t_storms
keep: 95%
by: 1 March 2027

Explain thunder.

## Inside

- Colliding ice · strong ^i_charge
  Ice rubbing on hail charges the cloud.
- Thunder is air expanding ^i_thunder
  Lightning heats the air so fast that it expands faster than sound.

## Outside

- Counting the distance ^i_count
  Three seconds is a kilometre.
- Sheet lightning ^i_sheet
  Ordinary lightning behind a cloud.

# Ozymandias ^t_poem
state: waiting

- I met a traveller from an antique land, ^i_line0
- Who said—“Two vast and trunkless legs of stone ^i_line1
- Stand in the desert. ^i_line2

<!-- Everything, as of 22 December 2026 (d_0123456789). Leave this line in: it is how Scry notices what has changed since. -->
`));

  test.each<[string, string, string[]]>([
    ['a name', edit(['Colliding ice', 'Ice on ice']), ['Rename “Colliding ice” to “Ice on ice”']],
    ['a sentence', edit(['Three seconds is a kilometre.', 'Three seconds is about a kilometre.']), ['Change “Counting the distance” to say “Three seconds is about a kilometre.”']],
    ['an emptied sentence is left as it was', edit(['  Three seconds is a kilometre.\n', '']), []],
    ['how well and by when', edit(['keep: 95%', 'keep: normally'], ['by: 1 March 2027', 'by: June 3 2027']), ['Keep “How storms work” at 90% instead of 95%', 'Know “How storms work” by 3 June 2027 instead of 1 March 2027']],
    ['settings taken out go back to the usual', edit(['keep: 95%\nby: 1 March 2027\n\nExplain thunder.\n', '']), ['Take the description off “How storms work”', 'Keep “How storms work” at 90% instead of 95%', 'Take the date off “How storms work”']],
    ['starting and stopping', edit(['state: waiting', 'state: learning'], ['keep: 95%', 'keep: 95%\nstate: paused']), ['Pause “How storms work”', 'Start “Ozymandias” now']],
    ['a new idea', edit(['- Sheet lightning', '- Ball lightning\n  Rare, and nobody knows why.\n- Sheet lightning']), ['Add “Ball lightning” to “How storms work”']],
    ['a wish', edit(['- Sheet lightning', '- [ ] Why some lightning never lands\n- Sheet lightning']), ['Have Scry write about “Why some lightning never lands” in “How storms work”']],
    ['a new topic, written out', edit(['# Ozymandias', '# Bread\n\n- Gluten\n  Two proteins that link when wet.\n- [ ] Why it rises\n\n# Ozymandias']), ['Add “Bread” with 1 idea', 'Have Scry write about “Why it rises” in “Bread”']],
    ['a new topic, only named', edit(['# Ozymandias', '# How bread rises\nkeep: 80%\n\n# Ozymandias']), ['Have Scry write “How bread rises”']],
    ['a new topic with names in it', edit(['# Ozymandias', '# How bread rises\n\n- Yeast\n\n# Reading clouds\n\n- Mackerel sky\n- [ ] Anvils\n\n# Ozymandias']), ['Have Scry write “How bread rises”, with “Yeast” in it', 'Have Scry write “Reading clouds”, with your 2 lines in it']],
    ['an idea taken out', edit(['- Sheet lightning ^i_sheet\n  Ordinary lightning behind a cloud.\n', '']), ['Put “Sheet lightning” away']],
    ['a topic taken out takes its ideas with it', WHOLE.replace(/# Ozymandias[^]*?(?=<!--)/, ''), ['Put “Ozymandias” away']],
    ['moved within', edit(['- Colliding ice · strong ^i_charge\n  Ice rubbing on hail charges the cloud.\n', ''], ['faster than sound.\n', 'faster than sound.\n- Colliding ice · strong ^i_charge\n  Ice rubbing on hail charges the cloud.\n']), ['Move “Thunder is air expanding” to the start of “How storms work”']],
    ['moved to another section', edit(['- Colliding ice · strong ^i_charge\n  Ice rubbing on hail charges the cloud.\n', ''], ['## Outside\n\n', '## Outside\n\n- Colliding ice · strong ^i_charge\n  Ice rubbing on hail charges the cloud.\n']), ['Put “Colliding ice” under “Outside”']],
    ['a section renamed is one thing', edit(['## Inside', '## In the cloud']), ['Rename the section “Inside” to “In the cloud”']],
    ['the order of topics', WHOLE.replace(/(# How storms[^]*?)(# Ozymandias[^]*?)(?=<!--)/, '$2$1'), ['Move “Ozymandias” to the top']],
    ['a line of a poem', edit(['Stand in the desert.', 'Stand in the desert. . . .']), ['Change the line “Stand in the desert.” to “Stand in the desert. . . .”']],
    ['a new line of a poem', edit(['- Stand in the desert. ^i_line2', '- Stand in the desert. ^i_line2\n- Near them, on the sand,']), ['Add “Near them, on the sand,” to “Ozymandias”']],
    ['an ID taken off by accident is still the same idea', edit([' · strong ^i_charge', '']), []],
    ['cut from here and typed there', edit(['- Sheet lightning ^i_sheet\n  Ordinary lightning behind a cloud.\n', ''], ['# Ozymandias', '# Kinds of lightning\n\n- Sheet lightning\n  Ordinary lightning behind a cloud.\n\n# Ozymandias']), ['Add “Kinds of lightning”', 'Move “Sheet lightning” to “Kinds of lightning”']],
    ['an ID nobody gave', edit(['^i_sheet', '^i_nope']), ['Put “Sheet lightning” away', '! 18: There is no idea i_nope. Take “^i_nope” off to add this as a new one.']],
    ['one ID twice', edit(['^i_sheet', '^i_count']), ['Put “Sheet lightning” away', '! 18: “^i_count” is on line 16 already. Take it off this line to make a new one.']],
    ['too strong', edit(['95%', '100%']), ['! 1: Keep has to be between 50% and 99%, not 100%.']],
    ['words that mean nothing', edit(['by: 1 March 2027', 'by: whenever'], ['Explain thunder.', 'Explain thunder.\nkeep: a lot']), ['Take the date off “How storms work”', '! 3: “whenever” is not a date I can read. Write it like 1 March 2027.', '! 6: “a lot” does not say how well to keep it. Write lightly, normally, must not forget, or a number like 90%.']],
  ])('%s', (_, text, want) => { const got = said(plan(text)); expect(got.sort()).toEqual([...want].sort()); });

  test('a piece of a document adds and changes, and never takes away', () => {
    const p = against('# how storms work\nstate: paused\n\n- Ball lightning\n  Rare.\n- counting the distance\n  Five seconds is a mile.\n', nowOf(STORMS), null);
    expect(said(p)).toEqual(['Pause “How storms work”', 'Add “Ball lightning” to “How storms work”', 'Change “Counting the distance” to say “Five seconds is a mile.”']);
  });

  test('someone else’s change stands where both changed the same thing', () => {
    const later = structuredClone(STORMS); later[0]!.ideas[1]!.claim = 'Air that hot expands with a bang.'; later[0]!.ideas[0]!.title = 'Ice and hail'; later[0]!.keep = 0.8;
    const p = against(edit(['so fast that it expands', 'so quickly that it expands'], ['keep: 95%', 'keep: 90%'], ['- Sheet lightning', '- Sheet lightning, or heat lightning']), nowOf(later), pull(STORMS));
    expect(said(p)).toEqual(['Rename “Sheet lightning” to “Sheet lightning, or heat lightning”', '! 1: The strength of “How storms work” was changed since this was pulled. It is “80%” now, and was left so.', '! 11: The sentence “Thunder is air expanding” was changed since this was pulled. It says “Air that hot expands with a bang.” now, and was left so.']);
    expect(p.problems.every((x) => !x.stops)).toBe(true);
  });
});

describe('order', () => {
  test('the fewest things move', () => {
    const slow = (o: number[]): number => { let best = 0; for (let m = 0; m < 1 << o.length; m++) { const s = o.filter((_, i) => m & (1 << i)); if (s.every((v, i) => !i || s[i - 1]! < v)) best = Math.max(best, s.length); } return best; };
    for (let seed = 1; seed < 300; seed++) { const d = dice(seed), o = Array.from({ length: d.upTo(9) }, (_, i) => i).sort(() => d.chance() - 0.5), kept = [...stayed(o)].sort((a, b) => a - b).map((i) => o[i]!); expect(kept.every((v, i) => !i || kept[i - 1]! < v)).toBe(true); expect(kept.length).toBe(slow(o)); }
  });
  test('positions follow the document, and nothing else moves unless there is no room', () => {
    for (let seed = 1; seed < 600; seed++) {
      const d = dice(seed), held = Array.from({ length: d.upTo(8) }, (_, i) => ({ id: 'h' + i, position: d.chance() < 0.2 ? Math.floor(i / 2) : i })).sort((a, b) => a.position - b.position), order = [...held.map((h) => h.id), ...Array.from({ length: d.upTo(4) }, (_, i) => 'n' + i)].sort(() => d.chance() - 0.5), rank = new Map(held.map((h, n) => [h.id, n])), known = order.filter((x) => rank.has(x)), stay = stayed(known.map((x) => rank.get(x)!)), loose = new Set(order.filter((x) => !rank.has(x) || !stay.has(known.indexOf(x))));
      const put = arrange(held, order, loose), at = new Map([...held.map((h) => [h.id, h.position] as const), ...put]), after = [...at].map(([x, p], n) => ({ x, p, n: rank.get(x) ?? n })).sort((a, b) => a.p - b.p || a.n - b.n).map((v) => v.x);
      expect(after, JSON.stringify({ held, order })).toEqual(order);
    }
  });
});
