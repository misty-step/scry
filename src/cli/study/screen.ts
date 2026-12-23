/** A session drawn in place: a picture coming out of its dust, words beside it or below, and keys read as they are pressed. */
import type { Ink } from '../../shared/ink.ts';
import { until } from '../../shared/memory.ts';
import { empty, lay, type, type Typed } from '../field.ts';
import { Keys, Stopped, type Key } from '../keys.ts';
import { Live } from '../live.ts';
import { painted, Scene, type Dots, type Moment } from '../picture.ts';
import { cut, pad, widthOf, type Terminal } from '../terminal.ts';
import { Board, thePicture, theWorld } from './ground.ts';
import type { Pictured, Pictures } from './pictures.ts';
import type { Given, Put } from './put.ts';
import type { Act, Asked, End, Heard, Learn, Stage, Taught } from './session.ts';
import { told, type Told } from './told.ts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** What stands beside or below the picture. The foot says which keys there are, and is gone once it has served. */
interface Words { lines: string[]; foot?: string[]; caret?: { row: number; col: number } }
const ON = ['enter', 'space', 'right'], KEYS: [key: string, does: string, act: Act][] = [['r', 'I was right', 'right'], ['b', 'bad question', 'bad'], ['a', 'ask about it', 'ask'], ['l', 'read the lesson', 'lesson'], ['q', 'stop', 'stop']];
const GAVE_UP: { given: Given; took: number } = { given: { text: '', how: 'gave_up' }, took: 0 }, SURE = 'Enter again if you don’t know.';

export class Screen implements Stage {
  private readonly t: Terminal; private readonly pictures: Pictures; private readonly keys: Keys; private readonly live: Live;
  /** The picture, and what it is of. The map takes its place where there is one. */
  private scene: Scene; private of: Pictured | null = null; private board: Board | null = null; private ink: Ink = 'vermilion'; private drift = 0; private moment: Moment = {};
  /** The words, made anew whenever something changes, the width of the terminal among them. */
  private view: () => Words = () => ({ lines: [] }); private words: Words = { lines: [] }; private rows = 11; private lead = -1;
  private explained = { told: 0, taught: 0 }; private under: string[] | null = null; private past: Told | null = null;
  /** What is on the line, for whoever leaves in the middle of it. */ draft = ''; readonly person = true;
  constructor(t: Terminal, pictures: Pictures) { this.t = t; this.pictures = pictures; this.keys = new Keys(t.io); this.live = new Live(t); this.scene = this.sized('scry'); t.io.out.on?.('resize', this.refit); }
  /** Asks the terminal for its background before anything is coloured. */
  async open() { if (this.t.io.env.COLORFGBG || !this.t.color) return; const dark = await this.keys.dark(); if (dark !== null) this.t.dark = dark; }
  close() { this.t.io.out.off?.('resize', this.refit); this.turn(); this.live.end(); this.keys.close(); }

  // ── Layout ─────────────────────────────────────────────────────────────────

  /** Wide enough for the picture to stand beside the words. */
  private get beside() { return this.t.width >= 84 && this.t.height >= 14; }
  private get measure() { return this.beside && !this.board ? Math.min(66, this.t.width - this.scene.cols - 7) : Math.min(this.t.width - 4, 76); }
  /** As large a picture as fits: square beside the words, wider above them, leaving `rows` for them below. */
  private sized(name: string) { const { t } = this, high = this.beside ? Math.min(20, t.height - 3, Math.floor(t.width * 0.19)) : Math.max(4, Math.min(13, t.height - 3 - this.rows)); return new Scene(this.beside ? high * 2 : Math.min(t.width - 4, high * 3), high, name); }
  private begin(ink: Ink, name: string, rows = 11) { this.ink = ink; this.rows = rows; this.of = this.board = this.under = this.past = null; this.scene = this.sized(name); this.moment = {}; this.lead = -1; this.draft = ''; }
  private fit(text: string, paint = (l: string) => l) { return this.t.fit(text, this.measure).map(paint); }
  /** Keys and what they do, side by side as far as there is room, and none broken in two. */
  private hints(all: (string | false | undefined)[], width = this.measure) { const lines: string[] = []; for (const h of all) if (h) { const last = lines.at(-1); if (last && widthOf(last) + 3 + widthOf(h) <= width) lines[lines.length - 1] = `${last}   ${h}`; else lines.push(...this.t.fit(h, width)); } return lines.map(this.dim); }
  private readonly dim = (l: string) => this.t.dim(l);
  private readonly bold = (l: string) => this.t.bold(l);

  private draw() {
    const { t } = this, pic = painted(this.board ? this.board.dots() : this.scene.at({ drift: this.drift, ...this.moment }), t, this.ink), { foot, caret } = this.words, lines = foot?.length ? [...this.words.lines, '', ...foot] : this.words.lines;
    if (this.beside && !this.board) {
      const wide = this.scene.cols; if (this.lead < 0) this.lead = Math.floor((pic.length - lines.length) / 2); const top = Math.max(0, Math.min(this.lead, pic.length - lines.length));
      this.live.draw(['', ...Array.from({ length: Math.max(pic.length, lines.length + top) }, (_, i) => { const w = lines[i - top]; return ` ${w ? `${pad(pic[i] ?? '', wide)}    ${w}` : pic[i] ?? ''}`.trimEnd(); })], caret && { row: caret.row + top + 1, col: caret.col + wide + 5 });
    } else this.live.draw(['', ...pic.map((p) => `  ${p}`.trimEnd()), '', ...lines.map((l) => (l ? '  ' + l : ''))], caret && { row: caret.row + pic.length + 2, col: caret.col + 2 });
  }
  private show(view = this.view) { this.view = view; this.words = view(); this.draw(); }
  /** The words as they are now, without the keys or the caret. */
  private still() { const { lines } = this.words; this.view = () => ({ lines }); this.words = this.view(); return lines; }
  /** Another width, another layout. */
  private readonly refit = () => { if (!this.board) { const { of, scene } = this; this.scene = this.sized(scene.name); this.lead = -1; if (of) void this.pictures.dots(of, this.scene.w, this.scene.h).then((d) => { if (d && this.of === of) { this.scene.become(d); this.draw(); } }); } this.show(); };
  /** Moves until it is done, or until a key says to get on with it. */
  private async play(ms: number, frame: (p: number) => void) { for (const from = performance.now(); ;) { const p = this.keys.pressed ? 1 : Math.min(1, (performance.now() - from) / ms); frame(p); this.draw(); if (p >= 1) return; await sleep(33); } }
  /** The dust takes its shape. Where there is none, it stays dust. */
  private async shape(idea: Pictured | null, moment: (p: number) => Moment) { const dots = idea && (await this.pictures.dots(idea, this.scene.w, this.scene.h)); if (!dots) { this.moment = {}; this.draw(); return; } this.of = idea; this.scene.become(dots); await this.play(850, (p) => { this.moment = moment(p); }); }
  private async key(): Promise<Key> { const k = await this.keys.next(); if (k.ctrl && (k.name === 'c' || (k.name === 'd' && !this.draft))) throw new Stopped(); return k; }

  // ── Asking ─────────────────────────────────────────────────────────────────

  async ask(it: Asked): Promise<Heard> {
    const { put: p } = it, from = performance.now(); if (!it.hint && !it.note) this.begin(it.ink, p.id);
    if (p.media?.kind === 'picture' && !this.of) await this.shape({ id: p.id, picture: p.media.src, glyph: '' }, (q) => ({ home: q }));
    const heard = await (p.kind === 'place' ? this.point(it) : p.kind === 'order' ? this.arrange(it) : this.write(it)); return 'hint' in heard ? heard : { ...heard, took: Math.round(performance.now() - from) };
  }
  /** Theirs now. The keys and the caret go; the words stay until there is something to say about them. */
  private sent<T extends Heard>(h: T): T { this.draft = ''; this.still(); return h; }

  /** A line to type on, or a choice to make. */
  private async write({ put: p, ink, hint, draft, note, first }: Asked): Promise<Heard> {
    const { t } = this; let it: Typed = empty(draft), on = -1, sure = false, say = note;
    const holds = p.kind === 'choose' ? 'Its number' : p.kind === 'spell' ? 'A word for each letter' : p.kind === 'recite' ? 'The line' : p.kind === 'estimate' ? `${amount(p.low, p.unit)} to ${amount(p.high, p.unit)}${p.unit && p.unit !== 'year' ? ' ' + p.unit : ''}` : 'Your answer';
    const words = (): Words => {
      const width = this.measure, lines = [...this.fit(p.prompt, this.bold), '']; if (p.before) lines.push(...this.fit(p.before, this.dim)); if (p.kind === 'spell') lines.push(t.bold([...p.word].join(' ')), '');
      p.choices.forEach((c, i) => t.fit(c.text, width - 4).forEach((l, k) => lines.push(`${i === on && !k ? t.tint(ink, '›') : ' '} ${k ? ' ' : t.dim(String(i + 1))} ${i === on ? t.bold(l) : l}`))); if (p.choices.length) lines.push('');
      const row = lines.length, typed = lay(it, width - 2); typed.lines.forEach((l, i) => lines.push((i ? '  ' : t.tint(ink, '› ')) + (it.text ? l : t.dim(holds))));
      const foot = say ? this.fit(say, this.dim) : hint ? this.fit(hint) : first ? this.fit('? for a hint. Enter alone if you don’t know.', this.dim) : []; return { lines, foot, caret: { row: row + typed.row, col: typed.col + 2 } };
    };
    const choose = (i: number) => { on = i; this.words = words(); const c = p.choices[i]!; return this.sent({ given: { text: c.text, how: 'chosen' as const, pick: [c.stored] }, took: 0 }); };
    for (this.draft = it.text, this.show(words); ;) {
      const k = await this.key(); this.drift++; say = '';
      if (k.name === 'enter') { if (it.text.trim()) return this.sent({ typed: it.text, took: 0 }); if (on >= 0) return choose(on); if (sure) return this.sent(GAVE_UP); sure = true; say = SURE; }
      else {
        sure = false; if (!it.text && k.text && p.choices[Number(k.text) - 1]) { this.keys.done(); return choose(Number(k.text) - 1); } if (!hint && (k.name === 'tab' || (k.text === '?' && !it.text))) return { hint: true, draft: it.text };
        if (p.choices.length && !it.text && (k.name === 'up' || k.name === 'down')) on = k.name === 'up' ? (on <= 0 ? p.choices.length : on) - 1 : (on + 1) % p.choices.length; else it = type(it, k) ?? it;
      }
      this.draft = it.text; this.show();
    }
  }
  /** The numbers in the order they are pressed; each goes up to its place. */
  private async arrange({ put: p, ink, hint, note }: Asked): Promise<Heard> {
    const { t } = this, picked: number[] = [], all = () => picked.length === p.items.length; let sure = false, say = note;
    const words = (): Words => {
      const rest = p.items.map((_, n) => n).filter((n) => !picked.includes(n)), row = (n: number, up: boolean) => t.fit(p.items[n]!, this.measure - 4).map((l, k) => `${k ? '   ' : up ? t.tint(ink, '●') + '  ' : t.dim(String(n + 1)) + '  '}${up ? t.bold(l) : l}`);
      return { lines: [...this.fit(p.prompt, this.bold), '', ...picked.flatMap((n) => row(n, true)), ...(picked.length && rest.length ? [''] : []), ...rest.flatMap((n) => row(n, false))], foot: say ? this.fit(say, this.dim) : hint ? this.fit(hint) : this.fit(!rest.length ? 'Enter, or Backspace to change it.' : picked.length ? 'And then?' : 'Press the number of the first.', this.dim) };
    };
    for (this.show(words); ;) {
      const k = await this.key(), n = Number(k.text || NaN) - 1; this.drift++; say = '';
      if (p.items[n] !== undefined && !picked.includes(n)) { picked.push(n); if (picked.length === p.items.length - 1) picked.push(p.items.findIndex((_, i) => !picked.includes(i))); }
      else if (k.name === 'backspace') { if (all()) picked.pop(); picked.pop(); } else if (!hint && (k.text === '?' || k.name === 'tab')) return { hint: true, draft: '' };
      else if (k.name === 'enter') { if (all()) return this.sent({ given: { text: picked.map((i) => p.items[i]).join('\n'), how: 'ordered' }, took: 0 }); if (sure) return this.sent(GAVE_UP); sure = !picked.length; if (sure) say = SURE; }
      this.show();
    }
  }
  /** A cross to move over the world, or over a picture. */
  private async point({ put: p, hint, note }: Asked): Promise<Heard> {
    if (!this.board) { const g = p.on === 'world' ? null : await this.pictures.grains(p.on); this.board = new Board(g ? thePicture(g) : theWorld(), 100, 60); }
    const board = this.board, say = note || hint || 'Arrows move the cross, + and - zoom. Enter to answer, x if you don’t know.';
    for (this.show(() => { const lines = this.fit(p.prompt, this.bold), foot = this.fit(say, say === hint ? undefined : this.dim); this.stretch(p, lines.length + foot.length + 1); return { lines, foot }; }); ;) {
      const k = await this.key(); if (board.key(k)) this.draw(); else if (k.name === 'enter' || k.name === 'space') return this.sent({ given: { text: board.says(), how: 'pointed', pick: board.answer() }, took: 0 }); else if (k.text === 'x') return this.sent(GAVE_UP); else if (!hint && (k.text === '?' || k.name === 'tab')) return { hint: true, draft: '' };
    }
  }
  /** The map as wide as the screen allows, and no taller than leaves room for the words. */
  private stretch(p: Put, rows: number) { const world = p.on === 'world', cols = Math.min(this.t.width - 4, 108), high = Math.max(5, Math.min(this.t.height - 4 - rows, Math.round(cols * (world ? 0.3 : 0.5)))); this.board!.size(world ? cols * 2 : high * 4, high * 4); }

  // ── Telling ────────────────────────────────────────────────────────────────

  /** While Scry reads the answer, the dust turns and draws in. */
  async wait<T>(work: Promise<T>): Promise<T> {
    let over = false; const end = work.then(() => { over = true; }, () => { over = true; });
    for (const from = performance.now(); await Promise.race([end, sleep(40)]), !over;) { if (!this.board && !this.of) { const s = (performance.now() - from) / 260; this.moment = { turn: s < 3 ? s : 3 + (s - 3) * 0.3 }; } this.draw(); }
    return work;
  }
  async tell(it: Told, idea: Pictured | null, again = false): Promise<Act> {
    const { result: r, put: p } = it, open = () => it.result.outcome !== 'right' && !it.gaveUp, hold = holds(it); let more = false; this.past = it;
    const foot = () => (more ? [['Enter', 'go on'], ...KEYS.filter(([k]) => k !== 'r' || open())].map(([k, does]) => `${pad(k!, 7)}${this.t.dim(does!)}`) : this.under ? this.hints(['Enter to go on', 'a ask more']) : this.explained.told < 2 || open() ? this.hints(['Enter to go on', open() && 'r I was right', '? more']) : []);
    const words = (): Words => ({ lines: this.under ?? told(this.t, it, this.measure, !!this.board), foot: foot() });
    if (this.board) { const at = it.opened?.body; if (at?.at && !again) this.board.reveal(at.at, it.gaveUp ? null : this.board.answer(), at.within ?? 0); this.show(() => { const w = words(); this.stretch(p, w.lines.length + w.foot!.length + 1); return w; }); }
    else if (again) { const from = this.moment.hold ?? 1; this.show(words); if (from !== hold && this.of) await this.play(600, (q) => { this.moment = { home: 1, hold: from + (hold - from) * q }; }); }
    else {
      // Below the picture there may now be more to say than there was. The picture gives way.
      this.lead = -1; this.view = words; this.words = words(); const rows = this.words.lines.length + 3, turn = this.moment.turn ?? 0; if (!this.beside && rows > this.rows) { this.rows = rows; this.scene = this.sized(p.id); } await this.shape(idea, (q) => ({ turn, home: q, hold }));
    }
    // A better sentence may arrive while they read. It takes the place of the plain one.
    let better = it.later?.then(() => null);
    for (let press = this.key(); ;) {
      const k = await (better ? Promise.race([press, better]) : press); if (!k) { better = undefined; if (it.remark && !it.overruled) this.show(); continue; }
      if (ON.includes(k.name)) { this.explained.told++; return 'next'; } if (k.name === 'escape') return 'stop'; if (k.text === '?') { more = !more; this.show(); }
      const act = KEYS.find(([key]) => key === k.text)?.[2]; if (act && (act !== 'right' || open())) { this.still(); if (act === 'right') this.under = null; return act; } press = this.key();
    }
  }
  async line(ask: string): Promise<string | null> {
    const above = this.still(); let it = empty();
    for (this.show(() => { const at = lay(it, this.measure - 2); return { lines: [...above, '', ...at.lines.map((l, i) => (i ? '  ' : this.t.tint(this.ink, '› ')) + (it.text ? l : this.t.dim(ask)))], caret: { row: above.length + 1 + at.row, col: at.col + 2 } }; }); ;) {
      const k = await this.key(); if (k.name === 'enter' || k.name === 'escape') { const said = k.name === 'enter' ? it.text.trim() : ''; if (said) this.still(); else this.show(() => ({ lines: above })); return said || null; } it = type(it, k) ?? it; this.show();
    }
  }
  /** Words that arrive bit by bit, under what is there. What was above makes room. */
  async stream(from: AsyncIterable<string>) {
    const above = [...this.still(), '']; let all = ''; const room = Math.max(4, this.t.height - 4 - (this.beside && !this.board ? 0 : (this.board ? this.board.dots().h / 4 : this.scene.rows) + 2));
    this.view = () => { const now = this.fit(all.trim()), left = room - now.length; return { lines: [...(left > 0 ? above.slice(-left) : []), ...now].slice(-room) }; }; for await (const bit of from) { all += bit; this.show(); }
    this.under = this.still();
  }
  note(text: string) { this.past = null; const above = this.still(); this.show(() => ({ lines: above, foot: this.fit(text, this.dim) })); }
  async enter() { for (; ;) { const k = await this.key(); if (ON.includes(k.name)) return true; if (k.name === 'escape' || k.text === 'q') return false; } }

  // ── Teaching ───────────────────────────────────────────────────────────────

  async teach({ idea, title, says, ink, known, note }: Learn): Promise<Taught> {
    const { t } = this, from = performance.now(), tall = says.map((s) => t.fit(s, Math.min(t.width - 4, 76)).length + 1); let n = 1; this.begin(ink, idea.id, 5 + Math.min(tall.reduce((a, b) => a + b, 0), Math.max(7, ...tall)));
    if (this.beside) this.lead = Math.max(0, Math.floor((this.scene.rows - this.fit([title, ...says].join('\n\n')).length) / 2));
    const words = (): Words => {
      // This step, and as many of those before it as there is room for.
      const head = this.fit(title, this.bold), steps = says.map((s) => this.fit(s)), room = t.height - 5 - head.length - (this.beside ? 0 : this.scene.rows + 2); let first = n - 1, used = steps[first]!.length + 1; while (first > 0 && used + steps[first - 1]!.length + 1 <= room) used += steps[--first]!.length + 1;
      const last = n >= says.length, offer = known && n === 1; return { lines: [...head, ...steps.slice(first, n).flatMap((s, i) => ['', ...(first + i < n - 1 ? s.map(this.dim) : s)])], foot: note && n === 1 ? this.fit(note, this.dim) : this.explained.taught < 2 || offer ? this.hints([last ? 'Enter when you have it' : 'Enter to go on', offer && 'k I know this']) : [] };
    };
    this.view = words; this.words = words(); await this.shape(idea, (q) => ({ home: q }));
    for (; ;) {
      const k = await this.key(); if (k.text === 'q') throw new Stopped(); if (k.text === 'k' && known) return { do: 'known', took: 0 }; if (!ON.includes(k.name)) continue;
      if (n < says.length) { n++; this.show(); } else { this.explained.taught++; return { do: 'learned', took: Math.round(performance.now() - from) }; }
    }
  }
  /** What was finished gives way to one line without its answer: it may be asked again before long, and should come from memory. */
  turn() {
    const { t, past } = this; this.view = () => ({ lines: [] }); this.words = this.view(); if (!past) { this.live.clear(); return; } this.past = null;
    const { result: r, put: p, ink } = past, when = r.outcome === 'miss' ? '' : until(r.due, r.at), room = Math.min(t.width - 2, 92) - 4 - (when ? when.length + 3 : 0), says = widthOf(p.prompt) > room ? cut(p.prompt, room).replace(/[\s,;:]*\S*…$/, '…') : p.prompt;
    this.live.draw([`  ${t.tint(ink, r.outcome === 'right' ? '●' : r.outcome === 'close' ? '◐' : '○')} ${t.dim(when ? pad(says, room) + '   ' + when : says)}`]); this.live.leave();
  }

  // ── The end ────────────────────────────────────────────────────────────────

  async end({ heading, notes, kept, offer }: End): Promise<boolean> {
    const { t } = this, few = kept.slice(-Math.max(1, Math.min(6, Math.floor(t.width / 18)))), all = (await Promise.all(few.map(async (k) => { const s = new Scene(16, 7, k.idea.id), d = await this.pictures.dots(k.idea, s.w, s.h); return d ? [{ s: s.become(d), ink: k.ink }] : []; }))).flat();
    const pictures = (home: number) => { const each = all.map(({ s, ink }) => painted(s.at({ home }), t, ink)); return each.length ? ['', ...each[0]!.map((_, row) => ('  ' + each.map((p) => pad(p[row]!, 16)).join('  ')).trimEnd())] : []; };
    const text = (lines: string[], paint: (l: string) => string) => lines.flatMap((l) => t.fit(l, Math.min(t.width - 4, 88))).map((l) => '  ' + paint(l)), words = ['', ...text([heading], this.bold), ...text(notes, this.dim)], foot = offer ? ['', ...this.hints([`Enter to ${offer}`, 'q to stop'], Math.min(t.width - 4, 88)).map((l) => '  ' + l)] : [];
    for (const from = performance.now(); ;) { const p = this.keys.pressed || !all.length ? 1 : Math.min(1, (performance.now() - from) / 900); this.live.draw([...pictures(p), ...words, ...foot]); if (p >= 1) break; await sleep(33); }
    // Whoever pressed Enter through a whole session should not find themselves in another one.
    if (offer) await sleep(400); this.keys.clear(); const on = !!offer && (await this.enter()); this.live.draw([...pictures(1), ...words]); this.live.leave(); if (on) { t.write('\n'); this.begin('vermilion', 'scry'); } return on;
  }
}
const amount = (n: number, unit: string) => (unit === 'year' ? String(n) : n.toLocaleString('en-US'));
/** How much of the picture stands: all of it when right, except the share that was missed when close, and little after a miss. */
function holds({ result: r }: Told): number { return r.outcome === 'right' ? 1 : r.outcome === 'miss' ? 0.3 : Math.max(0.5, Math.min(0.85, r.parts.filter((p) => p.got === 'yes').length / (r.parts.length || 1) || 0.75)); }
