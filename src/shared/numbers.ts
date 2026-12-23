/** Numbers and amounts however someone writes or says them: "a hundred and four", "30k", "nineteen eighty-nine", "3 × 10⁸", "about 70 °F". */

const listed = (words: string, from: number, step = 1) => words.split(' ').map((w, i): [string, number] => [w, from + i * step]);
const BELOW = new Map([...listed('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen', 0), ...listed('twenty thirty forty fifty sixty seventy eighty ninety', 20, 10), ['nought', 0], ['fourty', 40], ['ninty', 90]] as [string, number][]);
const NTH = new Map([...listed('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth', 1), ...listed('twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth hundredth', 20, 10)]);
const BIG = new Map([['dozen', 12], ['thousand', 1e3], ['million', 1e6], ['billion', 1e9], ['trillion', 1e12], ['mn', 1e6], ['bn', 1e9]] as [string, number][]);
const SHARE = new Map([['half', 1 / 2], ['halves', 1 / 2], ['third', 1 / 3], ['quarter', 1 / 4], ['fifth', 1 / 5], ['tenth', 1 / 10], ['½', 1 / 2], ['⅓', 1 / 3], ['⅔', 2 / 3], ['¼', 1 / 4], ['¾', 3 / 4]] as [string, number][]);
const ONE = new Set(['a', 'an']), MINUS = new Set(['minus', 'negative']), TIMES = new Set(['×', 'x', '*', '·', 'times']);

// ── Pieces ───────────────────────────────────────────────────────────────────

/** A word, a number in figures, or a sign, in lower case, with the words between spaces that it came from. */
export interface Piece { s: string; from: number; to: number }
const PIECE = /\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+(?![\d\p{L}])|(?<!\d)\.\d+|\d+(?:[.,']\d+)*|\p{L}+(?:'\p{L}+)*'?|[^\s\p{L}\d]/gu;
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹';

export function pieces(text: string): Piece[] {
  const t = text.normalize('NFC').replace(/[’‘`]/g, "'").replace(/[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (e) => '^' + [...e].map((c) => (c === '⁻' ? '-' : c === '⁺' ? '' : RAISED.indexOf(c))).join('')).replace(/(\d)k(?!\p{L})/gu, '$1\u0001');
  const word: number[] = []; let n = -1, space = true;
  for (const c of t) { const s = /\s/.test(c); if (!s && space) n++; space = s; for (let k = 0; k < c.length; k++) word.push(Math.max(0, n)); }
  const found: Piece[] = [];
  for (const m of t.matchAll(PIECE)) {
    const at = m.index, before = t[at - 1] ?? ' ', after = t[at + m[0].length] ?? ' '; let s = m[0].toLowerCase();
    if (s === '\u0001') s = 'thousand';                                                            // 30k
    else if (/^[-−–]$/.test(s)) { if (/\d/.test(after) && !/[\p{L}\d)]/u.test(before)) s = 'minus'; else if (/\p{L}/u.test(before) && /\p{L}/u.test(after)) continue; else s = '-'; }      // −5 · twenty-five · 25–35
    found.push({ s, from: word[at]!, to: word[at + m[0].length - 1]! });
  }
  return found;
}

// ── Numbers ──────────────────────────────────────────────────────────────────

/** "30,000", "3.14", "3,5", "30 000". A comma before three digits only groups them. */
const figure = (s = '') => (/^\.?\d/.test(s) ? Number(s.replace(/[\s,'](?=\d{3}(?!\d))/g, '').replace(',', '.')) : null);

export interface Read { value: number; /** "third", not "three" */ nth: boolean; /** The first piece after it */ end: number }
/** The longest number that starts at piece `at`. */
export function numberAt(w: readonly string[], at: number): Read | null {
  let i = at, nth = false;
  const minus = MINUS.has(w[i]!); if (minus) i++;
  const start = i, get = (m: ReadonlyMap<string, number>, k = i) => m.get(w[k] ?? ''), counts = (k: number) => w[k] === 'hundred' || BIG.has(w[k] ?? '');

  /** seven · seventy seven · 1,250 · 3rd · 2½ · 1/2 */
  const small = (): number | null => {
    const f = figure(w[i]);
    if (f !== null) {
      i++;
      if (/^(st|nd|rd|th)$/.test(w[i] ?? '')) { i++; nth = true; }
      else if (/^[½⅓⅔¼¾]$/.test(w[i] ?? '')) return f + SHARE.get(w[i++]!)!;
      else if (w[i] === '/') { const under = figure(w[i + 1]); if (under && f < under) { i += 2; return f / under; } }
      return f;
    }
    const n = get(BELOW), order = get(NTH);
    if (n === undefined) { if (order === undefined) return null; i++; nth = true; return order; }
    i++; const unit = get(BELOW), last = get(NTH);
    if (n >= 20 && unit && unit < 10) { i++; return n + unit; }
    if (n >= 20 && last && last < 10) { i++; nth = true; return n + last; }
    return n;
  };
  /** What comes after "hundred" or "thousand", if it is smaller: "and six" */
  const rest = (below: number, read: () => number | null): number => { const back = i; if (w[i] === 'and') i++; const n = read(); if (n !== null && n < below) return n; i = back; nth = false; return 0; };
  /** two hundred and six · three point one four · four and a half · two thirds · half */
  const part = (): number | null => {
    let n: number | null;
    if (w[i] === 'point') n = 0;
    else if (ONE.has(w[i]!) && counts(i + 1)) { i++; n = 1; }
    else if (get(SHARE) && w[i] !== 'third' && w[i] !== 'fifth' && w[i] !== 'tenth') n = SHARE.get(w[i++]!)!;
    else if (ONE.has(w[i]!) && get(SHARE, i + 1)) { n = get(SHARE, i + 1)!; i += 2; }
    else n = small();
    if (n === null) return null;
    if (w[i] === 'hundred') { i++; n = n * 100 + rest(100, small); }
    if (w[i] === 'point') { let tail = '', k = i + 1; for (let d; (d = figure(w[k]) ?? get(BELOW, k)) !== undefined && d < 10 && Number.isInteger(d); k++) tail += d; if (!tail) return i === start ? null : n; i = k; n = Number(`${n}.${tail}`); }
    else if (w[i] === 'and' && ONE.has(w[i + 1]!) && get(SHARE, i + 2)) { n += get(SHARE, i + 2)!; i += 3; }
    else { const share = get(SHARE) ?? SHARE.get((w[i] ?? '').replace(/s$/, '')); if (share && !nth && n >= 1 && n < 20 && Number.isInteger(n) && !/^[½⅓⅔¼¾]$/.test(w[i]!)) { i++; n *= share; } }
    return n;
  };
  /** ^8 · to the eighth · to the power of minus nine */
  const power = (): number | null => {
    const back = i; if (w[i] === '^') i++; else if (w[i] === 'to' && w[i + 1] === 'the') { i += 2; if (w[i] === 'power') i++; if (w[i] === 'of') i++; } else return null;
    const under = MINUS.has(w[i]!); if (under) i++; const n = small(); nth = false; if (n === null) { i = back; return null; } return under ? -n : n;
  };

  let n = part(); if (n === null) return null;
  // Years, and some other numbers, are said in pairs: nineteen eighty nine · eighteen oh five · two oh six.
  if (figure(w[start]) === null && Number.isInteger(n) && n >= 1 && n <= 20 && !nth && !ONE.has(w[start]!)) {
    const unit = get(BELOW, i + 1);
    if ((w[i] === 'oh' || w[i] === 'o') && unit !== undefined && unit < 10) { n = n * 100 + unit; i += 2; }
    else if (get(BELOW)! >= 10) n = n * 100 + small()!;
  }
  if ((w[i] === 'of' || ONE.has(w[i]!)) && n < 1) { const k = w[i] === 'of' ? i + 2 : i + 1; if (BIG.has(w[k] ?? '')) i = k; }      // half a million
  let total = 0; for (let big = get(BIG); big; big = get(BIG)) { i++; total += n * big; n = rest(big, part); }
  total += n;
  const e = power();
  if (e !== null) total **= e; else if (TIMES.has(w[i]!)) { const back = i; i++; const base = small(), up = base === 10 ? power() : null; if (up === null) i = back; else total *= 10 ** up; }
  return { value: Number((minus ? -total : total).toPrecision(12)), nth, end: i };
}

// ── Amounts ──────────────────────────────────────────────────────────────────

/** What a unit measures, how many of the simplest one it is, and for temperatures where it starts. */
interface Unit { of: string; by: number; from: number }
const UNITS = new Map<string, Unit>(Object.entries({
  length: 'm metre meter 1, km kilometre kilometer 1000, cm centimetre centimeter .01, mm millimetre millimeter .001, µm micron micrometre micrometer 1e-6, nm nanometre nanometer 1e-9, in inch inche .0254, ft foot feet .3048, yd yard .9144, mi mile 1609.344, ly 9.4607e15',
  mass: 'g gram gramme 1, kg kilogram kilo 1000, mg milligram .001, t tonne 1e6, oz ounce 28.3495, lb pound 453.592, st stone 6350.29',
  time: 's sec second 1, ms millisecond .001, min minute 60, h hr hour 3600, day 86400, week 604800, month 2629746, yr year 31556952, century centurie 3155695200',
  volume: 'l litre liter 1, ml millilitre milliliter .001, cl .01, gallon 3.78541, quart .946353, pint .473176, cup .236588, tbsp tablespoon .0147868, tsp teaspoon .00492892',
  energy: 'j joule 1, kj kilojoule 1000, kcal calorie kilocalorie 4184', power: 'w watt 1, kw kilowatt 1000, mw megawatt 1e6, hp horsepower 745.7', share: '% percent 1',
}).flatMap(([of, list]) => list.split(', ').flatMap((l) => { const names = l.split(' '), by = Number(names.pop()); return names.map((name): [string, Unit] => [name, { of, by, from: 0 }]); })));
for (const [names, by, from] of [['c celsius centigrade', 1, 273.15], ['f fahrenheit', 5 / 9, 255.3722222], ['k kelvin', 1, 0]] as const) for (const name of names.split(' ')) UNITS.set(name, { of: 'heat', by, from });
for (const [names, by] of [['mph', 0.44704], ['kph kmh kmph', 1 / 3.6]] as const) for (const name of names.split(' ')) UNITS.set(name, { of: 'length/time', by, from: 0 });

/** The unit that starts at piece `at`: "°C", "miles per hour", "m/s", "%". A bare "degrees" is a unit that says nothing. */
function unitAt(w: readonly string[], at: number): { unit: Unit | null; end: number } {
  let i = at; while (/^(°|º|degrees?|deg)$/.test(w[i] ?? '')) i++;
  const one = (): Unit | null => {
    if (w[i] === 'light' && /^years?$/.test(w[i + 1] ?? '')) { i += 2; return UNITS.get('ly')!; }
    if (w[i] === 'per' && w[i + 1] === 'cent') { i += 2; return UNITS.get('%')!; }
    const u = UNITS.get(w[i] ?? '') ?? UNITS.get((w[i] ?? '').replace(/s$/, '')); if (u) i++; return u ?? null;
  };
  const unit = one(); if (!unit) return { unit: null, end: i };
  const back = i; if (/^(\/|per|an?|every|each)$/.test(w[i] ?? '')) { i++; const under = one(); if (under) return { unit: { of: `${unit.of}/${under.of}`, by: unit.by / under.by, from: 0 }, end: i }; i = back; }
  return { unit, end: i };
}

interface Amount { value: number; unit: Unit | null; from: number; end: number }
function amounts(w: readonly string[]): Amount[] {
  const found: Amount[] = [];
  for (let i = 0; i < w.length;) {
    const n = numberAt(w, i); if (!n || n.nth) { i = n?.end ?? i + 1; continue; }
    let { unit, end } = unitAt(w, n.end), value = n.value;
    if (w[end] === 'below' && (w[end + 1] === 'zero' || end === w.length - 1)) { value = -value; end += 2; }
    if (/^bce?$/.test(w[end] ?? '')) { value = -value; end++; } else if (/^(ad|ce)$/.test(w[end] ?? '')) end++;
    found.push({ value, unit, from: i, end: Math.min(end, w.length) }); i = end;
  }
  return found;
}
/** The amount in another unit, or null when they measure different things. An amount without a unit is taken to be in the one asked for. */
const into = (a: Amount, want: Unit | null): number | null => (a.unit && want ? (a.unit.of === want.of ? (a.value * a.unit.by + a.unit.from - want.from) / want.by : null) : a.unit === UNITS.get('s') && a.value % 10 === 0 ? a.value + 5 /* the 1780s */ : a.value);

/** Where someone takes back what they said before. "No" alone is not enough: "there is no gravity". */
export const TAKES_BACK = /\b(?:no,? wait|wait,? no|no,? sorry|sorry,? no|no,? actually|no,? hang on|i mean|i meant|scratch that|make that|or rather|correction|wait|actually|sorry)\b/gi;
export const lastSaid = (text: string) => { const last = [...text.matchAll(TAKES_BACK)].at(-1); return last ? text.slice(last.index + last[0].length) : null; };

/** The one amount someone means, in the unit asked for. "Between A and B" is the middle. Null when there is none, or several, or it measures something else. */
export function amountIn(text: string, unit = '', log = false): number | null {
  const last = lastSaid(text), again = last && amountIn(last, unit, log); if (typeof again === 'number') return again;
  const w = pieces(text).map((p) => p.s), found = amounts(w), asked = pieces(unit).map((p) => p.s), many = BIG.get(asked[0] ?? ''), want = unitAt(asked, many ? 1 : 0).unit;
  if (!found.length || found.length > 2) return null;
  const [a, b] = found as [Amount, Amount?]; let value: number | null;
  if (b) {
    const between = w.slice(a.end, b.from).join(' '); if (!(/^(to|-|or|till|until)$/.test(between) || (between === 'and' && w[a.from - 1] === 'between') || (between === 'no' && a.value !== b.value))) return null;
    if (between === 'no') value = into(b, want);
    else {
      // "Between twenty five and thirty five thousand": the first borrows what the second was counted in.
      const high = into(b, want), by = [1e9, 1e6, 1e3].find((x) => b.value >= x && a.value < b.value / x), low = into({ ...a, value: a.value * (by ?? 1), unit: a.unit ?? b.unit }, want);
      value = low === null || high === null ? null : log && low > 0 && high > 0 ? Math.sqrt(low * high) : (low + high) / 2;
    }
  } else value = into(a, want);
  return value === null ? null : many && Math.abs(value) >= many / 10 ? value / many : value;
}

const HEDGES = new Set("about around roughly approximately approx circa ca some maybe perhaps probably nearly almost just exactly it's its it is was that's the answer in at of i think guess say like um uh er so ~ ≈ . , ? ! ; : ( )".split(' '));
/** The amount, when there is nothing else in the text. */
function alone(text: string): Amount | null { const w = pieces(text).map((p) => p.s), found = amounts(w), a = found[0]; return found.length === 1 && w.every((s, i) => (i >= a!.from && i < a!.end) || HEDGES.has(s)) ? a! : null; }
/** Whether both are the same amount and nothing else: "100 °C" and "two hundred and twelve fahrenheit". A unit the answer does not have needs a reader. */
export function sameAmount(answer: string, said: string): boolean {
  const a = alone(answer), b = a && alone(said); if (!a || !b || (b.unit && !a.unit)) return false;
  if (!b.unit || (a.unit!.of === b.unit.of && a.unit!.by === b.unit.by && a.unit!.from === b.unit.from)) return a.value === b.value;
  const value = into(b, a.unit); return value !== null && Math.abs(value - a.value) <= Math.abs(a.value) * 0.005;
}
