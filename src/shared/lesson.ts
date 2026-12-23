/**
 * A drawn lesson, read strictly. A model or another agent wrote it, so none of it is trusted: only the few shapes and classes a drawing may use
 * are understood, and what is kept is numbers, never markup. The server stores what `write` says rather than what it was given, and the app
 * reads that again. Plain code throughout, because the server that checks a drawing has no browser.
 */
export const SIDE = 400;
/** The height of a label, and of a word, number or formula that is itself the thing drawn. */
export const LABEL = 17, WORD = 30;

export type Fill = 'none' | 'ink' | 'soft' | 'paper' | 'spot' | 'tint';
export type Line = 'none' | 'ink' | 'spot';
export interface Paint { fill: Fill; line: Line; thin: boolean; dash: boolean }
export const MOTIONS = ['flow', 'pulse', 'rise', 'sink', 'jitter'] as const;
export type Motion = (typeof MOTIONS)[number];
/** How a thing stands apart from its outline. */
export interface Turn { how: 'move' | 'turn'; n: number[] }
export type Point = readonly [number, number];
export interface Box { l: number; t: number; r: number; b: number }

export interface Part {
  /** Who this is from one step to the next: its id, its place in a group that has one, or, with neither, what it looks like. */
  key: string; named: boolean;
  paint: Paint; motion: Motion | null;
  /** Where in its slow movement this begins, 0 to 1. Parts that touch share it, so a pellet and the charge drawn on it move as one. */
  beat: number;
  turns: Turn[];
  /** One letter for each stroke of the pen: M L Q C Z, and A B D E for arcs, whose two flags are in the letter so that every number can be blended. T is text. */
  ops: string; nums: number[];
  words: string; anchor: 'start' | 'middle' | 'end'; big: boolean;
}

/** What one drawing may hold. A good one has about thirty parts; past these it is a mistake or an attack, and the rest is not read. */
const MOST = { chars: 80_000, parts: 300, nums: 12_000, depth: 24, reach: 4_000, words: 60 };
/** How many numbers each letter takes. */
export const TAKES: Record<string, number> = { M: 2, L: 2, Q: 4, C: 6, A: 5, B: 5, D: 5, E: 5, Z: 0, T: 2 };
export const ARCS = ['A', 'B', 'D', 'E'];

/** Every place the pen touches, as an index into `nums`: the other numbers of an arc are sizes. */
export function points(ops: string, visit: (i: number) => void) {
  let i = 0;
  for (const op of ops) { if (ARCS.includes(op)) visit(i + 3); else for (let k = 0; k < TAKES[op]!; k += 2) visit(i + k); i += TAKES[op]!; }
}

const short = (n: number) => String(Math.round(n * 10) / 10);
/** The radius of an arc, never rounded up: one a hair too large for its two ends draws half a circle flat, one too small is enlarged until it fits. */
const radius = (n: number) => String(Math.max(0.1, Math.floor(n * 10 + 1e-6) / 10));
/** The outline as path data, moved by dx and dy. */
export function pen(ops: string, nums: ArrayLike<number>, dx = 0, dy = 0): string {
  let d = '', i = 0;
  const at = (k: number) => `${short(nums[i + k]! + dx)} ${short(nums[i + k + 1]! + dy)}`;
  for (const op of ops) {
    const arc = ARCS.indexOf(op);
    d += arc >= 0 ? `A${radius(nums[i]!)} ${radius(nums[i + 1]!)} ${short(nums[i + 2]!)} ${arc >> 1} ${arc & 1} ${at(3)}` : op === 'Z' ? 'Z' : op === 'C' ? `C${at(0)} ${at(2)} ${at(4)}` : op === 'Q' ? `Q${at(0)} ${at(2)}` : op + at(0);
    i += TAKES[op]!;
  }
  return d;
}

// ---- reading ---------------------------------------------------------------------------------------------------------

const sane = (n: number) => (Number.isFinite(n) ? Math.max(-MOST.reach, Math.min(MOST.reach, n)) : 0);
const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
const numbers = (s: string | undefined) => (s?.match(new RegExp(NUMBER, 'g')) ?? []).slice(0, MOST.nums).map((n) => sane(Number(n)));

/** Path data in absolute M L Q C A Z. Like a browser, it keeps what came before the first thing it cannot read. */
function path(d: string): { ops: string; nums: number[] } {
  const letter = /[\s,]*([MLHVCSQTAZ])/iy, number = new RegExp(`[\\s,]*(${NUMBER})`, 'y'), flag = /[\s,]*([01])/y;
  let ops = '', at = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, hx = 0, hy = 0, was = ''; const nums: number[] = [];
  const next = (re: RegExp) => { re.lastIndex = at; const m = re.exec(d); if (!m) return null; at = re.lastIndex; return m[1]!; };
  const take = (kinds: string) => { const out: number[] = []; for (const k of kinds) { const v = next(k === 'f' ? flag : number); if (v === null) return null; out.push(sane(Number(v))); } return out; };
  while (at < d.length && nums.length < MOST.nums) {
    const said = next(letter);
    if (said) cmd = said; else if (!cmd || cmd === 'Z' || cmd === 'z') break; else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
    const op = cmd.toUpperCase(), rel = cmd !== op, ox = rel ? x : 0, oy = rel ? y : 0;
    if (!ops && op !== 'M') break;
    if (op === 'Z') { ops += 'Z'; x = sx; y = sy; was = 'Z'; continue; }
    const n = take({ M: 'nn', L: 'nn', H: 'n', V: 'n', C: 'nnnnnn', S: 'nnnn', Q: 'nnnn', T: 'nn', A: 'nnnffnn' }[op]!);
    if (!n) break;
    if (op === 'M' || op === 'L') { x = n[0]! + ox; y = n[1]! + oy; ops += op; nums.push(x, y); if (op === 'M') { sx = x; sy = y; } }
    else if (op === 'H') { x = n[0]! + ox; ops += 'L'; nums.push(x, y); }
    else if (op === 'V') { y = n[0]! + oy; ops += 'L'; nums.push(x, y); }
    else if (op === 'A') { const tx = n[5]! + ox, ty = n[6]! + oy, rx = Math.abs(n[0]!), ry = Math.abs(n[1]!); if (rx && ry) { ops += ARCS[n[3]! * 2 + n[4]!]!; nums.push(rx, ry, n[2]!, tx, ty); } else { ops += 'L'; nums.push(tx, ty); } x = tx; y = ty; }
    else {
      const smooth = op === 'S' || op === 'T', cubic = op === 'C' || op === 'S', kin = cubic ? 'CS' : 'QT';
      const lead = smooth ? (kin.includes(was) ? [2 * x - hx, 2 * y - hy] : [x, y]) : [n[0]! + ox, n[1]! + oy];
      const rest = (smooth ? n : n.slice(2)).map((v, i) => v + (i % 2 ? oy : ox)), all = [...lead, ...rest];
      ops += cubic ? 'C' : 'Q'; nums.push(...all); hx = all.at(-4)!; hy = all.at(-3)!; x = all.at(-2)!; y = all.at(-1)!;
    }
    was = op;
  }
  return { ops, nums };
}

const round = (x: number, y: number, rx: number, ry: number) => ({ ops: 'MBBZ', nums: [x - rx, y, rx, ry, 0, x + rx, y, rx, ry, 0, x - rx, y] });
/** Every shape becomes an outline, so there is one thing to paint, measure and move. Null when there is nothing to see. */
function shape(tag: string, a: Record<string, string>): { ops: string; nums: number[] } | null {
  const n = (k: string) => numbers(a[k])[0] ?? 0;
  if (tag === 'path') { const p = path(a.d ?? ''); return p.ops.length > 1 ? p : null; }
  if (tag === 'circle') return n('r') > 0 ? round(n('cx'), n('cy'), n('r'), n('r')) : null;
  if (tag === 'ellipse') return n('rx') > 0 && n('ry') > 0 ? round(n('cx'), n('cy'), n('rx'), n('ry')) : null;
  if (tag === 'line') return { ops: 'ML', nums: [n('x1'), n('y1'), n('x2'), n('y2')] };
  if (tag === 'rect') {
    const x = n('x'), y = n('y'), w = n('width'), h = n('height'); if (w <= 0 || h <= 0) return null;
    const r = Math.min(Math.max(n('rx'), n('ry'), 0), w / 2, h / 2);
    return r ? { ops: 'MLBLBLBLBZ', nums: [x + r, y, x + w - r, y, r, r, 0, x + w, y + r, x + w, y + h - r, r, r, 0, x + w - r, y + h, x + r, y + h, r, r, 0, x, y + h - r, x, y + r, r, r, 0, x + r, y] } : { ops: 'MLLLZ', nums: [x, y, x + w, y, x + w, y + h, x, y + h] };
  }
  const at = numbers(a.points); if (at.length % 2) at.pop();
  return at.length < 4 ? null : { ops: 'M' + 'L'.repeat(at.length / 2 - 1) + (tag === 'polygon' ? 'Z' : ''), nums: at };
}

/** A transform as it was written. */
interface Said { how: Turn['how'] | 'size' | 'matrix'; n: number[] }
const HOW: Record<string, Said['how']> = { translate: 'move', scale: 'size', rotate: 'turn', matrix: 'matrix' };
function turns(s: string | undefined): Said[] {
  const out: Said[] = [];
  for (const [, name, inside] of (s ?? '').slice(0, 400).matchAll(/([a-zA-Z]{1,12})\s{0,4}\(([^()]{0,200})\)/g)) {
    const how = HOW[name!], n = numbers(inside); if (!how || !n.length) continue;
    out.push({ how, n: how === 'move' ? [n[0]!, n[1] ?? 0] : how === 'size' ? [n[0]!, n[1] ?? n[0]!] : how === 'turn' ? [n[0]!, n[1] ?? 0, n[2] ?? 0] : n.length === 6 ? n : [1, 0, 0, 1, 0, 0] });
  }
  return out.slice(0, 6);
}
type Outline = { ops: string; nums: number[] };
/**
 * Drawn at four times its size, a thing keeps the same line and the same grain. So a size is worked into the outline, and what is left to move it by is shifts and
 * turns, which stay apart from it so that what turns goes round and not straight across.
 */
function settled(said: Said[], of: Outline): Outline & { turns: Turn[] } {
  const list = said.flatMap(plainer), out: Turn[] = []; let x = 1, y = 1;
  for (const [i, { how, n }] of list.entries()) {
    if (how === 'size') { x *= n[0]!; y *= n[1]!; }
    else if (how === 'move') out.push({ how, n: [n[0]! * x, n[1]! * y] });
    else if (how === 'turn' && Math.abs(x) === Math.abs(y)) out.push({ how, n: [x === y ? n[0]! : -n[0]!, n[1]! * x, n[2]! * y] });
    // Squeezed and then turned, or slanted: there is no telling its shape from its turning any more.
    else return { ...bent(of, times([x, 0, 0, y, 0, 0], matrixOf(list.slice(i)))), turns: out };
  }
  return { ...(x === 1 && y === 1 ? of : bent(of, [x, 0, 0, y, 0, 0])), turns: out };
}
/** A matrix said as a shift, a turn and a size, unless it slants. */
function plainer(t: Said): Said[] {
  if (t.how !== 'matrix') return [t];
  const [a, b, c, d, e, f] = t.n as Matrix, x = Math.hypot(a, b), y = x && (a * d - b * c) / x; if (!x || Math.abs(a * c + b * d) > 1e-3 * x * x) return [t];
  return [{ how: 'move', n: [e, f] }, ...(b ? [{ how: 'turn' as const, n: [(Math.atan2(b, a) * 180) / Math.PI, 0, 0] }] : []), { how: 'size', n: !b ? [a, d] : Math.abs(x - y) < 1e-3 * x ? [x, x] : [x, y] }];
}
function bent({ ops, nums }: Outline, m: Matrix): Outline {
  const out: Outline = { ops: '', nums: [] }, wide = Math.abs(m[0]), high = Math.abs(m[3]), turned = m[0] * m[3] - m[1] * m[2] < 0; let i = 0, x = 0, y = 0;
  const put = (op: string, at: Point) => { out.ops += op; out.nums.push(...apply(m, at)); };
  for (const op of ops) {
    const n = nums.slice(i, (i += TAKES[op]!)), arc = ARCS.indexOf(op);
    if (arc < 0) { out.ops += op; for (let k = 0; k < n.length; k += 2) out.nums.push(...apply(m, [n[k]!, n[k + 1]!])); }
    else if (!m[1] && !m[2] && (!n[2] || wide === high)) { out.ops += ARCS[turned ? arc ^ 1 : arc]!; out.nums.push(n[0]! * wide, n[1]! * high, turned ? -n[2]! : n[2]!, ...apply(m, [n[3]!, n[4]!])); }
    else for (const at of along(x, y, n[0]!, n[1]!, n[2]!, arc > 1, arc % 2 === 1, n[3]!, n[4]!, 12)) put('L', at);
    if (n.length) [x, y] = n.slice(-2) as [number, number];
  }
  return out;
}

const PAINTS = new Set(['ink', 'fine', 'solid', 'soft', 'paper', 'spot', 'spot-line', 'spot-text', 'dash', 'label', 'word']);
/** What the classes ask for. `soft spot` is the engraved tone in the accent; `fine` thins a line of either colour. */
function paintOf(c: string[], text: boolean): Paint {
  const has = (k: string) => c.includes(k);
  if (text) return { fill: has('spot-text') || has('spot') ? 'spot' : 'ink', line: 'none', thin: false, dash: false };
  const fill: Fill = has('spot') ? (has('soft') ? 'tint' : 'spot') : has('solid') ? 'ink' : has('soft') ? 'soft' : has('paper') ? 'paper' : 'none';
  const line: Line = has('spot-line') ? 'spot' : has('ink') || has('fine') || has('dash') || fill === 'none' ? 'ink' : 'none';
  return { fill, line, thin: has('fine'), dash: has('dash') };
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', minus: '−', times: '×', deg: '°' };
const plain = (s: string) => s.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|([a-z]{2,6}));/gi, (_, d, h, n) => { const c = d ? Number(d) : h ? parseInt(h, 16) : 0; return n ? (ENTITY[n] ?? '') : c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : ''; }).replace(/[\p{C}\s]+/gu, ' ');
/** The same words always give the same number. */
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

const SHAPES = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']), ROOMS = new Set(['svg', 'g', 'text', 'tspan']), UNSEEN = new Set(['title', 'desc', 'metadata']);
const ATTRIBUTES = new Set(['id', 'class', 'transform', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'points', 'text-anchor', 'dx', 'dy', 'viewbox', 'under']);
/** An element a drawing may use, with the attributes it may have. Words are a mark with no tag. */
export interface Mark { tag: string; a: Record<string, string>; kids: Mark[]; said: string }

/** The elements of a drawing. Whatever is not on the lists is left out, with all that is inside it; `odd` names what somebody meant to be seen, or that has no business here. */
export function marks(svg: string): { marks: Mark[]; odd: string[] } {
  const odd = new Set<string>(), text = svg.slice(0, MOST.chars), top: Mark = { tag: '', a: {}, kids: [], said: '' }, stack = [top], shut: string[] = []; let count = 0;
  if (svg.length > MOST.chars) odd.add(TOO_MUCH);
  const words = (from: number, to: number) => { const at = stack.at(-1)!; if (!shut.length && to > from && (at.tag === 'text' || at.tag === 'tspan')) at.kids.push({ tag: '', a: {}, kids: [], said: text.slice(from, Math.min(to, from + 400)) }); };
  for (let i = 0; i < text.length;) {
    const lt = text.indexOf('<', i); words(i, lt < 0 ? text.length : lt); if (lt < 0) break;
    const ends = text.startsWith('<!--', lt) ? '-->' : text.startsWith('<![CDATA[', lt) ? ']]>' : null;
    if (ends) { const e = text.indexOf(ends, lt); if (e < 0) break; i = e + 3; continue; }
    let j = lt + 1, quote = '';
    for (; j < text.length; j++) { const c = text[j]!; if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break; }
    if (j >= text.length) { odd.add('a tag that never ends'); break; }
    const inside = text.slice(lt + 1, j), tag = /^\/?\s*([A-Za-z][\w:.-]{0,40})/.exec(inside)?.[1]?.toLowerCase(), empty = inside.endsWith('/'); i = j + 1;
    if (!tag || inside[0] === '!' || inside[0] === '?') continue;
    // An end tag closes back to where it began, so one element left open inside does not swallow the rest.
    if (inside[0] === '/') { if (shut.length) { const k = shut.lastIndexOf(tag); if (k >= 0) shut.length = k; continue; } let k = stack.length - 1; while (k > 0 && stack[k]!.tag !== tag) k--; if (k > 0) stack.length = k; continue; }
    const shape = SHAPES.has(tag), at = stack.at(-1)!, fits = (shape || ROOMS.has(tag)) && !(at.tag === 'text' || at.tag === 'tspan' ? tag !== 'tspan' : tag === 'tspan');
    if (shut.length || !fits) { if (!shut.length && !UNSEEN.has(tag)) odd.add(`<${tag}>`); if (!empty && shut.length < 500) shut.push(tag); continue; }
    if (++count > MOST.parts * 2 || stack.length > MOST.depth) { odd.add(TOO_MUCH); if (!empty) shut.push(tag); continue; }
    const mark: Mark = { tag, a: attributes(inside.slice(tag.length)), kids: [], said: '' }; at.kids.push(mark); if (!empty) stack.push(mark);
  }
  if (stack.length > 1 || shut.length) odd.add('a tag that is not closed');
  return { marks: top.kids, odd: [...odd] };
}
const TOO_MUCH = 'far too much of it';
function attributes(s: string): Record<string, string> {
  const out: Record<string, string> = {}, one = /[\s/]*([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y;
  for (let m = one.exec(s), n = 0; m && n < 40; m = one.exec(s), n++) { const k = m[1]!.toLowerCase(); if (ATTRIBUTES.has(k)) out[k] ??= m[2] ?? m[3] ?? ''; }
  return out;
}

const named = (id: string | undefined) => (id && /^[\w:./-]{1,60}$/.test(id) ? id : null);
function classes(a: Record<string, string>) {
  const all = (a.class ?? '').slice(0, 200).toLowerCase().split(/\s+/);
  return { paints: all.filter((c) => PAINTS.has(c)), motion: MOTIONS.find((m) => all.includes(m)) ?? null };
}
/** A drawing made on some other sheet is fitted to ours. */
function view(a: Record<string, string>): Said[] {
  const [x, y, w, h] = numbers(a.viewbox); if (!w || !h || w < 0 || h < 0 || (!x && !y && w === SIDE && h === SIDE)) return [];
  const k = SIDE / Math.max(w, h); return [{ how: 'move', n: [-x! * k + (SIDE - w * k) / 2, -y! * k + (SIDE - h * k) / 2] }, { how: 'size', n: [k, k] }];
}

interface Room { id: string | null; paints: string[]; motion: Motion | null; turns: Said[]; kids: number }
/** The parts of a drawing, in the order they are painted. A label goes along with what it is in, but stays upright and the size it is. */
export function understand(list: Mark[]): { parts: Part[]; odd: string[] } {
  const parts: Part[] = [], seen = new Map<string, number>(); let total = 0, spilt = false;
  const inner = (m: Mark, room: Room): Room => { const c = classes(m.a); return { id: named(m.a.id) ?? room.id, paints: c.paints.length ? c.paints : room.paints, motion: c.motion ?? room.motion, turns: [...room.turns, ...(m.tag === 'svg' ? view(m.a) : turns(m.a.transform))].slice(0, 8), kids: 0 }; };
  const add = (m: Mark, room: Room, geometry: { ops: string; nums: number[] }, words = '', sub = 0) => {
    if (parts.length >= MOST.parts || (total += geometry.nums.length) > MOST.nums) { spilt = true; return; }
    const { paints, motion, turns: said } = inner(m, room), text = geometry.ops === 'T', place = named(m.a.id) ?? (room.id && !sub ? `${room.id}/${room.kids++}` : room.id ? `${room.id}/${room.kids - 1}` : null);
    let key = (place ?? '~' + hash([geometry.ops, words, paints, geometry.nums.map(Math.round)].join()).toString(36)) + (sub ? `/${sub}` : ''); const again = seen.get(key) ?? 0; seen.set(key, again + 1); if (again) key += `#${again + 1}`;
    parts.push({ key, named: place !== null, paint: paintOf(paints, text), motion, beat: 0, ...(text && !paints.includes('word') ? { ...bent(geometry, matrixOf(said)), turns: [] } : settled(said, geometry)), words, anchor: m.a['text-anchor'] === 'middle' ? 'middle' : m.a['text-anchor'] === 'end' ? 'end' : 'start', big: text && paints.includes('word') });
  };
  const walk = (m: Mark, room: Room) => {
    if (m.tag === 'text') lines(m).forEach((l, i) => add(m, room, { ops: 'T', nums: [l.x, l.y] }, l.said, i));
    else if (m.tag === 'g' || m.tag === 'svg') { const own = inner(m, room); for (const k of m.kids) walk(k, own); if (own.id === room.id) room.kids += own.kids; }
    else { const g = shape(m.tag, m.a); if (g) add(m, room, g); }
  };
  const top: Room = { id: null, paints: [], motion: null, turns: [], kids: 0 }; for (const m of list) walk(m, top);
  beats(parts);
  return { parts, odd: spilt ? [TOO_MUCH] : [] };
}
/** A label broken over lines is a label for each line. */
function lines(m: Mark): { x: number; y: number; said: string }[] {
  const out = [{ x: numbers(m.a.x)[0] ?? 0, y: numbers(m.a.y)[0] ?? 0, said: '' }], first = (s: string | undefined, or: number) => numbers(s)[0] ?? or;
  const walk = (k: Mark) => {
    if (!k.tag) { out.at(-1)!.said += k.said; return; }
    const at = out.at(-1)!; if (k.a.y !== undefined || k.a.dy !== undefined) out.push({ x: k.a.x === undefined ? at.x + first(k.a.dx, 0) : first(k.a.x, at.x), y: k.a.y === undefined ? at.y + first(k.a.dy, 0) * (k.a.dy!.includes('em') ? LABEL : 1) : first(k.a.y, at.y), said: '' });
    k.kids.forEach(walk);
  };
  m.kids.forEach(walk); return out.map((l) => ({ ...l, said: plain(l.said).trim().slice(0, MOST.words) })).filter((l) => l.said);
}
export function read(svg: string): { parts: Part[]; odd: string[] } { const m = marks(svg), u = understand(m.marks); return { parts: u.parts, odd: [...new Set([...m.odd, ...u.odd])] }; }

/** Parts that move alike and touch are one thing. */
function beats(parts: Part[]) {
  const of = parts.filter((p) => p.motion && p.motion !== 'flow'), boxes = of.map((p) => box(p)), root = of.map((_, i) => i);
  const top = (i: number): number => (root[i] === i ? i : (root[i] = top(root[i]!)));
  for (let i = 0; i < of.length; i++) for (let j = 0; j < i; j++) if (of[i]!.motion === of[j]!.motion && over(boxes[i]!, boxes[j]!, 4)) root[top(i)] = top(j);
  const first = new Map<number, string>(); of.forEach((p, i) => { const r = top(i), k = first.get(r); if (k === undefined || p.key < k) first.set(r, p.key); });
  of.forEach((p, i) => { p.beat = (hash(first.get(top(i))!) % 97) / 97; });
}

// ---- writing ---------------------------------------------------------------------------------------------------------

const NAMES: Record<Turn['how'], string> = { move: 'translate', turn: 'rotate' };
export const transformOf = (t: Turn[]) => t.map((x) => `${NAMES[x.how]}(${x.n.map((v) => Math.round(v * 1000) / 1000).join(' ')})`).join(' ');
const escaped = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
function classOf(p: Part): string {
  if (p.ops === 'T') return [p.big ? 'word' : 'label', p.paint.fill === 'spot' && 'spot-text', p.motion].filter(Boolean).join(' ');
  const { fill, line, thin, dash } = p.paint;
  return [{ none: '', ink: 'solid', soft: 'soft', paper: 'paper', spot: 'spot', tint: 'spot soft' }[fill], line === 'spot' ? 'spot-line' : line === 'ink' && !thin ? 'ink' : '', line !== 'none' && thin ? 'fine' : '', dash ? 'dash' : '', p.motion].filter(Boolean).join(' ');
}
/** The drawing again, holding nothing but what was understood. */
export function write(parts: Part[]): string {
  return `<svg viewBox="0 0 ${SIDE} ${SIDE}">${parts.map((p) => {
    const head = `${p.named ? ` id="${p.key.replace(/#\d+$/, '')}"` : ''} class="${classOf(p)}"${p.turns.length ? ` transform="${transformOf(p.turns)}"` : ''}`;
    return p.ops === 'T' ? `<text${head} x="${short(p.nums[0]!)}" y="${short(p.nums[1]!)}"${p.anchor === 'start' ? '' : ` text-anchor="${p.anchor}"`}>${escaped(p.words)}</text>` : `<path${head} d="${pen(p.ops, p.nums)}"/>`;
  }).join('')}</svg>`;
}

// ---- measuring -------------------------------------------------------------------------------------------------------

type Matrix = [number, number, number, number, number, number];
const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export function matrixOf(t: Said[]): Matrix {
  return t.reduce<Matrix>((m, { how, n }) => {
    if (how === 'move') return times(m, [1, 0, 0, 1, n[0]!, n[1]!]);
    if (how === 'size') return times(m, [n[0]!, 0, 0, n[1]!, 0, 0]);
    if (how === 'matrix') return times(m, n as Matrix);
    const c = Math.cos((n[0]! * Math.PI) / 180), s = Math.sin((n[0]! * Math.PI) / 180), [, x, y] = n as [number, number, number];
    return times(m, [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]);
  }, [1, 0, 0, 1, 0, 0]);
}
export const apply = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** An arc as points along it, by way of its centre, as the SVG standard describes. */
function along(x1: number, y1: number, rx: number, ry: number, rot: number, large: boolean, sweep: boolean, x2: number, y2: number, per: number): Point[] {
  const f = (rot * Math.PI) / 180, c = Math.cos(f), s = Math.sin(f), dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, px = c * dx + s * dy, py = c * dy - s * dx;
  const big = Math.sqrt(Math.max(1, (px * px) / (rx * rx) + (py * py) / (ry * ry))), a = rx * big, b = ry * big, d = a * a * py * py + b * b * px * px;
  const k = d ? (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (a * a * b * b - d) / d)) : 0, qx = (k * a * py) / b, qy = (-k * b * px) / a;
  const cx = c * qx - s * qy + (x1 + x2) / 2, cy = s * qx + c * qy + (y1 + y2) / 2, from = Math.atan2((py - qy) / b, (px - qx) / a);
  let turn = Math.atan2((-py - qy) / b, (-px - qx) / a) - from; if (sweep && turn < 0) turn += 2 * Math.PI; if (!sweep && turn > 0) turn -= 2 * Math.PI;
  const steps = Math.max(2, Math.ceil((Math.abs(turn) / Math.PI) * per * 2));
  return Array.from({ length: steps }, (_, i) => { const t = from + (turn * (i + 1)) / steps, u = a * Math.cos(t), v = b * Math.sin(t); return [c * u - s * v + cx, s * u + c * v + cy] as const; });
}
export interface Run { at: Point[]; closed: boolean }
/** The outline as straight runs, before its transforms. `per` is how many pieces a curve is cut into. */
export function runs(ops: string, nums: ArrayLike<number>, per = 8): Run[] {
  const out: Run[] = []; let i = 0, x = 0, y = 0, now: Run | null = null;
  const n = (k: number) => nums[i + k]!;
  for (const op of ops) {
    if (op === 'M' || !now) { now = { at: [], closed: false }; out.push(now); }
    if (op === 'Z') { now.closed = true; [x, y] = now.at[0] ?? [x, y]; now = null; }
    else if (op === 'C') { for (let k = 1; k <= per; k++) { const t = k / per, u = 1 - t; now.at.push([u * u * u * x + 3 * u * u * t * n(0) + 3 * u * t * t * n(2) + t * t * t * n(4), u * u * u * y + 3 * u * u * t * n(1) + 3 * u * t * t * n(3) + t * t * t * n(5)]); } x = n(4); y = n(5); }
    else if (op === 'Q') { for (let k = 1; k <= per; k++) { const t = k / per, u = 1 - t; now.at.push([u * u * x + 2 * u * t * n(0) + t * t * n(2), u * u * y + 2 * u * t * n(1) + t * t * n(3)]); } x = n(2); y = n(3); }
    else if (ARCS.includes(op)) { const a = ARCS.indexOf(op); now.at.push(...along(x, y, n(0), n(1), n(2), a > 1, a % 2 === 1, n(3), n(4), per)); x = n(3); y = n(4); }
    else { x = n(0); y = n(1); now.at.push([x, y]); }
    i += TAKES[op]!;
  }
  return out.filter((r) => r.at.length);
}
/** The same, where it lies in the square. */
export const outline = (p: Part, per?: number): Run[] => { const m = matrixOf(p.turns); return runs(p.ops, p.nums, per).map((r) => (p.turns.length ? { ...r, at: r.at.map((q) => apply(m, q)) } : r)); };

/** Advance widths in hundredths of the type size, space to tilde: Geist at 500, and Redaction for words that are the subject. */
const GEIST = [24, 23, 36, 51, 64, 81, 65, 19, 29, 29, 43, 56, 21, 42, 21, 49, 67, 41, 63, 62, 63, 64, 60, 53, 62, 61, 30, 30, 55, 54, 55, 57, 92, 69, 69, 71, 70, 61, 59, 71, 72, 28, 61, 66, 58, 89, 74, 75, 66, 74, 68, 65, 57, 69, 69, 97, 63, 59, 56, 36, 47, 36, 44, 56, 26, 56, 61, 56, 61, 58, 41, 61, 59, 26, 28, 61, 28, 88, 59, 59, 61, 61, 39, 54, 41, 59, 56, 83, 61, 55, 55, 39, 27, 39, 52];
const REDACTION = [25, 24, 40, 74, 49, 78, 72, 24, 42, 42, 42, 52, 24, 42, 24, 37, 59, 37, 50, 52, 60, 52, 57, 49, 54, 57, 24, 24, 52, 52, 52, 43, 76, 72, 66, 66, 73, 66, 64, 75, 77, 33, 57, 73, 64, 92, 76, 73, 62, 73, 69, 54, 66, 76, 72, 102, 72, 72, 61, 36, 37, 36, 57, 45, 50, 50, 55, 44, 57, 47, 33, 46, 58, 29, 27, 56, 29, 87, 58, 52, 57, 55, 43, 41, 33, 58, 55, 78, 53, 54, 46, 38, 37, 38, 55];
/** How wide the words will be. Letters outside the table are taken as wide ones, so a guess never lets two labels touch. */
export function wide(words: string, big = false): number {
  const table = big ? REDACTION : GEIST; let w = 0;
  for (const c of words.normalize('NFC')) { const i = c.codePointAt(0)! - 32; w += table[i] ?? (i > 0x1100 && !/[\u2000-\u2bff]/.test(c) ? 100 : 62); }
  return (w * (big ? WORD : LABEL)) / 100;
}
export function textBox(p: Part, x = p.nums[0]!, y = p.nums[1]!): Box {
  const w = wide(p.words, p.big), h = p.big ? WORD : LABEL, l = p.anchor === 'middle' ? x - w / 2 : p.anchor === 'end' ? x - w : x;
  const flat = { l, t: y - h * 0.74, r: l + w, b: y + h * 0.2 };
  return p.turns.length ? around([[flat.l, flat.t], [flat.r, flat.t], [flat.r, flat.b], [flat.l, flat.b]].map((q) => apply(matrixOf(p.turns), q as unknown as Point))) : flat;
}
function around(at: Iterable<Point>): Box { const b = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }; for (const [x, y] of at) { b.l = Math.min(b.l, x); b.t = Math.min(b.t, y); b.r = Math.max(b.r, x); b.b = Math.max(b.b, y); } return b; }
/** What a part covers, without the thickness of its line. */
export const box = (p: Part): Box => (p.ops === 'T' ? textBox(p) : around(outline(p).flatMap((r) => r.at)));
export const over = (a: Box, b: Box, room = 0) => a.l < b.r + room && b.l < a.r + room && a.t < b.b + room && b.t < a.b + room;

// ---- labels ----------------------------------------------------------------------------------------------------------

const crosses = (b: Box, [x1, y1]: Point, [x2, y2]: Point) => {
  if (Math.max(x1, x2) < b.l || Math.min(x1, x2) > b.r || Math.max(y1, y2) < b.t || Math.min(y1, y2) > b.b) return false;
  const inside = (x: number, y: number) => x > b.l && x < b.r && y > b.t && y < b.b; if (inside(x1, y1) || inside(x2, y2)) return true;
  const side = (x: number, y: number) => Math.sign((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)), s = side(b.l, b.t);
  return side(b.r, b.t) !== s || side(b.r, b.b) !== s || side(b.l, b.b) !== s;
};
const within = (at: Point[], x: number, y: number) => { let odd = false; for (let i = 0, j = at.length - 1; i < at.length; j = i++) { const [xi, yi] = at[i]!, [xj, yj] = at[j]!; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd; } return odd; };

export interface Obstacle { part: Part; box: Box; runs: Run[] }
export const obstacles = (parts: Part[]): Obstacle[] => parts.filter((p) => p.ops !== 'T').map((part) => { const r = outline(part); return { part, box: around(r.flatMap((x) => x.at)), runs: r }; });
/** How badly words sit here: 0 is clear paper. A line through them is poor, solid ink under them is unreadable. */
export function crowding(at: Box, things: Obstacle[]): number {
  let bad = Math.max(0, 6 - at.l, 6 - at.t, at.r - (SIDE - 6), at.b - (SIDE - 6)) * 40;
  for (const { part, box: b, runs: rs } of things) {
    if (!over(at, b, 2)) continue;
    const { fill, line, thin } = part.paint;
    if (line !== 'none') { let hits = 0; for (const { at: q, closed } of rs) for (let i = closed ? 0 : 1; i < q.length; i++) if (crosses(at, q[(i || q.length) - 1]!, q[i]!)) hits++; if (hits) bad += (thin ? 12 : 34) + Math.min(hits, 12) * (thin ? 1 : 3); }
    if (fill !== 'none' && fill !== 'paper') { let under = 0; for (let u = 0; u < 7; u++) for (let v = 0; v < 3; v++) if (rs.some((r) => within(r.at, at.l + ((at.r - at.l) * (u + 0.5)) / 7, at.t + ((at.b - at.t) * (v + 0.5)) / 3))) under++; bad += (under / 21) * (fill === 'soft' || fill === 'tint' ? 40 : 160); }
  }
  return bad;
}
/** Two labels nearer than this read as one. */
export const BESIDE = 13;
/**
 * Moves each label to the nearest clear place. Models put words well but cannot measure them, so a label lies across a line in one drawing of five.
 * The same label in the next step goes the same way if it can, so that it does not hop about.
 */
export function settle(steps: Part[][]): Part[][] {
  const went = new Map<string, Point>();
  return steps.map((parts) => {
    const things = obstacles(parts), texts = parts.filter((p) => p.ops === 'T' && !p.turns.length), placed: Box[] = parts.filter((p) => p.ops === 'T' && p.turns.length).map((p) => box(p)), at = new Map<Part, Point>();
    // The biggest words are the subject and stay; then those that sit well already, so that the crowded ones move around them.
    const order = texts.map((p) => ({ p, bad: crowding(textBox(p), things) })).sort((a, b) => Number(b.p.big) - Number(a.p.big) || a.bad - b.bad);
    for (const { p } of order) {
      const [x, y] = p.nums as [number, number], hint = went.get(p.key);
      const cost = (dx: number, dy: number) => { const b = textBox(p, x + dx, y + dy); return crowding(b, things) + placed.reduce((n, q) => n + (over(b, q, 5) ? 220 : over(b, q, BESIDE) ? 26 : 0), 0) + Math.hypot(dx, dy) * (p.big ? 2 : 0.7) + (hint ? Math.hypot(dx - hint[0], dy - hint[1]) * 0.7 : 0); };
      let best: Point = [0, 0], least = cost(0, 0);
      if (least >= 10) for (const far of [5, 10, 16, 23, 31, 40, 52, 66]) for (let k = 0; k < 16; k++) { const a = (k * Math.PI) / 8, dx = Math.round(Math.cos(a) * far), dy = Math.round(Math.sin(a) * far), c = cost(dx, dy); if (c < least - 0.01) { least = c; best = [dx, dy]; } }
      went.set(p.key, best); at.set(p, best); placed.push(textBox(p, x + best[0], y + best[1]));
    }
    return parts.map((p) => { const by = at.get(p); return by && (by[0] || by[1]) ? { ...p, nums: [p.nums[0]! + by[0], p.nums[1]! + by[1]] } : p; });
  });
}
