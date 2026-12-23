/** What a set asks, and what counts as pointing at a place: made by code from what a model listed. */
import { describe, expect, test } from 'vitest';
import { judgeHere } from '../src/shared/judge.ts';
import type { Body } from '../src/shared/types.ts';
import { draft, type Draft } from '../src/server/make/ask.ts';
import { lies } from '../src/server/make/atlas.ts';
import { anew, asking, spelling, type One, type Roster } from '../src/server/make/set.ts';

const like = (...names: string[]) => names;
const one = (a: string, b: string, more: Partial<One> = {}): One => ({ id: `i_${a}_${b}`, a, b, also: [], wrong: [], script: '', say: '', note: '', like: like(), section: '', scene: '', at: null, ...more });
const set = (members: One[], more: Partial<Roster> = {}): Roster => ({ kind: 'fact', names: 'b', ask: 'What is {a}?', back: 'What does “{b}” mean?', says: '{a} is {b}.', after: '', sort: '', spell: '', words: [], place: '', members, ...more });
const choices = (d: Draft) => (d.body.kind === 'choose' ? d.body.options.map((o) => o.text) : []), chosen = (all: Draft[]) => all.filter((d) => d.body.kind === 'choose').map(choices);

const word = (a: string, b: string, ...l: string[]) => one(a, b, { say: b, like: like(...l) });
const KITCHEN = set([word('glass', 'vaso', 'taza', 'copa'), word('pan', 'sartén', 'olla'), word('chair', 'silla', 'mesa'), word('salt', 'sal', 'azúcar'), word('spoon', 'cuchara', 'cuchillo'), word('knife', 'cuchillo', 'cuchara'), word('pot', 'olla', 'sartén'), word('cup', 'taza', 'vaso'), word('table', 'mesa', 'silla'), word('sugar', 'azúcar', 'sal'), word('goblet', 'copa', 'vaso'), word('taxi', 'taxi')], { kind: 'word', names: 'a', ask: 'What is the Spanish word for {a}?' });
const member = (r: Roster, a: string) => r.members.find((m) => m.a === a)!;

describe('choices in a set', () => {
  test('are what people mix up, in both directions', () => {
    for (const m of KITCHEN.members.filter((x) => x.like[0])) {
      const [forward, back] = chosen(asking(KITCHEN, m)), rival = KITCHEN.members.find((o) => o.b === m.like[0])!;
      expect(forward, m.b).toContain(rival.b); expect(back, m.b).toContain(rival.a);
    }
  });
  test('both of two it is confused with come before what only looks alike', () => { expect(chosen(asking(KITCHEN, member(KITCHEN, 'glass')))).toEqual([['vaso', 'taza', 'copa'], ['glass', 'cup', 'goblet']]); });
  test('later visits take the next likeliest, and never the same three again', () => {
    const m = member(KITCHEN, 'glass'), had = asking(KITCHEN, m), kept = (all: Draft[]) => all.map((d) => ({ prompt: d.prompt, body: JSON.stringify(d.body) })), seen = new Set<string>();
    for (let visit = 0; visit < 3; visit++) { const more = anew(KITCHEN, m, 2, new Set(), kept(had)); expect(more.length).toBeGreaterThan(0); had.push(...more); }
    for (const c of chosen(had)) { const key = [...c].sort().join(); expect(seen.has(key)).toBe(false); seen.add(key); }
  });
});

describe('the rungs of a word', () => {
  const rungs = (r: Roster, a: string) => asking(r, member(r, a)).filter((d) => d.body.kind === 'recall').map((d) => [d.rung, d.media ? 'heard' : d.answer]);
  test('understanding a foreign word comes before saying it', () => { expect(rungs(KITCHEN, 'glass')).toEqual([[4, 'vaso'], [3, 'glass'], [3, 'heard']]); });
  test('a capital is still named before its country, and a hard word of their own language explained before it is found', () => {
    expect(rungs(set([one('France', 'Paris'), one('Spain', 'Madrid')], { kind: 'place' }), 'France')).toEqual([[3, 'Paris'], [4, 'France']]);
    expect(rungs(set([one('obdurate', 'stubborn'), one('laconic', 'of few words')], { kind: 'word', names: 'a' }), 'obdurate')).toEqual([[3, 'stubborn'], [4, 'obdurate']]);
  });
});

describe('words to spell', () => {
  const names = 'Anton Berta Cäsar Dora Emil Friedrich Gustav Heinrich Ida Julius Kaufmann Ludwig Martha Nordpol Otto Paula Quelle Richard Samuel Theodor Ulrich Viktor Wilhelm Xanthippe Ypsilon Zacharias'.split(' '), HERE = ['Bad', 'Dach', 'Bach', 'Hafen', 'Garten', 'Abend', 'Straße'];
  const german = (words: string[]) => set(names.map((b) => one(b[0]!, b)), { kind: 'symbol', names: 'a', back: '', spell: 'Buchstabiere „{word}“ am Telefon.', words });
  const spelled = (r: Roster) => r.members.flatMap((m, n) => spelling(r, m, new Set(r.members.slice(0, n).map((o) => o.id)), new Set(), 1, { real: true })).map((d) => (d.body as Extract<Body, { kind: 'spell' }>).word);
  test('are in the language of the topic when it gave some', () => { const all = spelled(german(HERE)); expect(all.length).toBeGreaterThan(3); expect(all.every((w) => HERE.some((h) => h.toUpperCase() === w))).toBe(true); });
  test('and English when it gave none', () => { expect(spelled(german([])).length).toBeGreaterThan(15); });
});

describe('pointing at a place', () => {
  const map = (name: string, country: string, longitude: number, latitude: number, more: object = {}) => draft({ ask: 'map', rung: 2, prompt: `Where is ${name}?`, name, country, longitude, latitude, why: '', ...more });
  const tap = (d: Draft | null, at: [number, number]) => judgeHere(d!, { text: '', how: 'pointed', pick: at })!;
  const whole = (name: string, x: number, y: number) => map(name, name, x, y, { is: 'country', along: [], within: 0 });
  test.each<[string, [number, number], [string, [number, number]][], [string, [number, number]][]]>([
    ['Brazil', [-53, -10], [['São Paulo', [-46.6, -23.5]], ['Manaus', [-60, -3.1]]], [['Montevideo', [-56.2, -34.9]], ['Lima', [-77, -12]]]],
    ['Russia', [100, 62], [['Moscow', [37.6, 55.75]], ['Vladivostok', [131.9, 43.1]], ['Anadyr, past 180°', [177.5, 64.7]]], [['Reykjavík', [-21.9, 64.1]], ['Kyiv', [30.5, 50.45]], ['Helsinki', [24.9, 60.2]]]],
    ['Luxembourg', [6.1, 49.7], [['Luxembourg', [6.1, 49.6]]], [['Paris', [2.35, 48.85]], ['Frankfurt', [8.7, 50.1]]]],
    ['Belgium', [4.6, 50.6], [['Bruges', [3.2, 51.2]]], [['Amsterdam', [4.9, 52.37]], ['Paris', [2.35, 48.85]]]],
    ['Slovenia', [14.8, 46.1], [['Ljubljana', [14.5, 46.05]]], [['Vienna', [16.4, 48.2]]]],
    ['Rwanda', [29.9, -2], [['Kigali', [30.06, -1.95]]], [['Bujumbura', [29.36, -3.38]], ['Kampala', [32.6, 0.3]]]],
    ['Portugal', [-8, 39.6], [['Porto', [-8.6, 41.15]], ['Madeira', [-17, 32.75]]], [['Madrid', [-3.7, 40.4]]]],
  ])('%s is anywhere inside its borders, and not in the next country', (name, at, inside, outside) => {
    const d = whole(name, ...at); for (const [where, p] of inside) expect([where, tap(d, p).outcome]).toEqual([where, 'right']); for (const [where, p] of outside) expect([where, tap(d, p).outcome]).not.toEqual([where, 'right']);
  });
  test('a desert or a river is all of it, and says how far from the nearest part someone was', () => {
    const sahara = map('the Sahara', 'Algeria', 9, 23, { is: 'wide', within: 500, along: [[-12, 21], [-3, 23], [6, 24], [15, 24], [24, 24], [31, 20]] }), nile = map('the Nile', 'Sudan', 32, 19, { is: 'wide', within: 200, along: [[31, 30], [32.6, 25.7], [31, 19.5], [32.5, 15.6], [31.5, 9], [32.5, 2]] });
    expect([tap(sahara, [-10, 20]), tap(sahara, [29, 20]), tap(sahara, [9, 23])].map((j) => j.outcome)).toEqual(['right', 'right', 'right']); expect([tap(sahara, [2.35, 48.85]), tap(sahara, [25, -5])].map((j) => j.outcome)).toEqual(['miss', 'miss']);
    expect(tap(nile, [31.2, 30]).outcome).toBe('right'); const far = tap(nile, [18, 4.4]); expect(far.outcome).toBe('miss'); expect(Number(/^([\d,]+) km away/.exec(far.note)![1]!.replace(',', ''))).toBeLessThan(1700);
  });
  test('a city, and anything whose extent did not come back, is one point and a circle', () => {
    for (const more of [{}, { is: 'spot', along: [], within: 0 }, { is: 'wide', along: [], within: 0 }, { is: 'wide', along: [[999, 5], [1]], within: 40 }]) { const { along, land, within } = map('Lima', 'Peru', -77, -12, more)!.body as Extract<Body, { kind: 'place' }>; expect([along, land, within]).toEqual([undefined, undefined, 350]); }
    expect((map('Schottland', 'United Kingdom', -4, 57, { is: 'wide', along: [[-4, 55.5], [-4, 58]], within: 20 })!.body as Extract<Body, { kind: 'place' }>)).toMatchObject({ within: 150, shape: 'United Kingdom' });
  });
  test('an outline kept with a question is small', () => { for (const [n, x, y] of [['Canada', -100, 60], ['Indonesia', 113, -1], ['Russia', 100, 62]] as const) expect(JSON.stringify(whole(n, x, y)!.body).length).toBeLessThan(10_000); expect(JSON.stringify(whole('Belgium', 4.6, 50.6)!.body).length).toBeLessThan(800); });
  test('in a set too, a country is all of it', () => {
    const r = set([['France', 'Paris', 2.5, 46.6], ['Brazil', 'Brasília', -53, -10], ['Germany', 'Berlin', 10.4, 51.1]].map(([a, b, longitude, latitude]) => one(a as string, b as string, { at: { longitude: longitude as number, latitude: latitude as number, country: a as string, is: 'country' } })), { kind: 'place', names: 'a', place: 'Where is {name}?' }), d = asking(r, r.members[1]!).find((x) => x.body.kind === 'place')!;
    expect(tap(d, [-46.6, -23.5]).outcome).toBe('right'); expect(tap(d, [-68.1, -16.5]).outcome).not.toBe('right');
  });
});

describe('a place in the wrong country', () => {
  const where = (s: string) => s.split('; ').map((x) => { const [name, country, lon, lat] = x.split(', '); return [name!, country!, Number(lon), Number(lat)] as const; });
  test('an island lies in the country it belongs to', () => {
    const lost = where('Tenerife, Spain, -16.6, 28.3; Gran Canaria, Spain, -15.6, 28; Lanzarote, Spain, -13.6, 29; Rhodes, Greece, 28, 36.2; Lesbos, Greece, 26.3, 39.2; Madeira, Portugal, -17, 32.75; São Miguel, Portugal, -25.5, 37.8; Galápagos, Ecuador, -90.5, -0.7; Easter Island, Chile, -109.35, -27.1; Nuuk, Denmark, -51.7, 64.2; Gibraltar, United Kingdom, -5.35, 36.14; Bermuda, United Kingdom, -64.75, 32.3; Tahiti, France, -149.4, -17.7; Réunion, France, 55.5, -21.1; San Juan, United States, -66.1, 18.4; Malé, Maldives, 73.5, 4.2; Yamoussoukro, Ivory Coast, -5.3, 6.8').filter(([, c, x, y]) => lies([x, y], c) !== true); expect(lost).toEqual([]);
    expect(draft({ ask: 'map', rung: 2, prompt: 'Where are the Galápagos Islands?', name: 'Galápagos', country: 'Ecuador', longitude: -90.5, latitude: -0.7 })).not.toBeNull();
  });
  test('what was really put in the wrong place is still caught', () => {
    const missed = where('Paris, Spain, 2.35, 48.85; Lisbon, Brazil, -9.1, 38.7; Quito with its numbers swapped, Ecuador, -0.2, -78.5; Reykjavík, Russia, -21.9, 64.1; Suva north of the line, Fiji, 178.4, 18.1; London, Denmark, -0.1, 51.5').filter(([, c, x, y]) => lies([x, y], c) !== false); expect(missed).toEqual([]);
  });
});
