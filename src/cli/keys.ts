/** Keys as they are pressed, one at a time. */
import type { Io } from './terminal.ts';

/** `name` is the key (enter, left, a …), `text` what it would type, if anything. */
export interface Key { name: string; text: string; ctrl: boolean; alt: boolean; shift: boolean }
/** Someone wants to leave. */
export class Stopped extends Error {}

const NAMED: Record<string, string> = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', Z: 'tab', '1~': 'home', '3~': 'delete', '4~': 'end', '5~': 'pageup', '6~': 'pagedown', '7~': 'home', '8~': 'end' };
const SEQUENCE = /^\x1b(?:\[(?:200~([\s\S]*?)\x1b\[201~|([0-9;:?<=>]*)([ -/]*)([@-~]))|O([A-Za-z])|\](?:[^\x07\x1b]*)(?:\x07|\x1b\\)|([\s\S]))/, BEGUN = /^\x1b(?:\[[0-9;:?<=> -/]*|O|\][^\x07]*|)$/;
const key = (name: string, text = '', more: Partial<Key> = {}): Key => ({ name, text, ctrl: false, alt: false, shift: false, ...more });
function plain(c: string): Key {
  const n = c.charCodeAt(0);
  if (c === '\r' || c === '\n') return key('enter'); if (c === '\t') return key('tab'); if (c === '\x7f' || c === '\b') return key('backspace'); if (c === '\x1b') return key('escape');
  return n < 32 ? key(String.fromCharCode(n + 96), '', { ctrl: true }) : key(c === ' ' ? 'space' : c.toLowerCase(), c, { shift: c !== c.toLowerCase() });
}

/** Reads the terminal while it is open. Whatever is typed ahead waits its turn. */
export class Keys {
  private readonly io: Io; private readonly waiting: Key[] = []; private left = ''; private want: ((k: Key) => void) | null = null; private habit = 0; private late: NodeJS.Timeout | undefined; private asked: ((reply: string) => void) | null = null;
  private readonly hear = (chunk: Buffer | string) => { this.left += chunk.toString(); this.read(); };
  constructor(io: Io) { this.io = io; io.in.setEncoding('utf8'); io.in.setRawMode?.(true); io.in.on('data', this.hear); io.in.resume(); io.out.write('\x1b[?2004h'); }
  close() { clearTimeout(this.late); this.io.in.off('data', this.hear); this.io.in.setRawMode?.(false); this.io.in.pause(); this.io.out.write('\x1b[?2004l\x1b[?25h'); }
  /** Whether a key is waiting to be read: time to cut an animation short. */
  get pressed() { return this.waiting.length > 0; }
  next(): Promise<Key> { const k = this.waiting.shift(); return k ? Promise.resolve(k) : new Promise((done) => { this.want = done; }); }
  /** Forget what was typed before the question was there. */
  clear() { this.waiting.length = 0; }
  /** An Enter out of habit, right after a key that needed none, belongs to that key. */
  done() { if (this.waiting[0]?.name === 'enter') this.waiting.shift(); else this.habit = performance.now() + 700; }

  private give(k: Key) { const habit = k.name === 'enter' && performance.now() < this.habit; this.habit = 0; if (habit) return; const f = this.want; this.want = null; if (f) f(k); else this.waiting.push(k); }
  private read() {
    clearTimeout(this.late);
    while (this.left) {
      if (this.left[0] !== '\x1b') { const c = String.fromCodePoint(this.left.codePointAt(0)!); this.left = this.left.slice(c.length); this.give(plain(c)); continue; }
      const m = SEQUENCE.exec(this.left);
      if (!m || (m[6] !== undefined && this.left.length === 1)) { if (BEGUN.test(this.left) || this.left.startsWith('\x1b[200~')) { this.late = setTimeout(() => { const [first, rest] = [this.left[0]!, this.left.slice(1)]; this.left = rest; this.give(plain(first)); this.read(); }, 60); return; } this.left = this.left.slice(1); this.give(key('escape')); continue; }
      this.left = this.left.slice(m[0].length); const [, paste, numbers = '', , end, simple, alt] = m;
      if (paste !== undefined) this.give(key('paste', paste.replace(/\r\n?/g, '\n')));
      else if (m[0].startsWith('\x1b]') || (end === 'c' && numbers.startsWith('?'))) this.asked?.(m[0]);
      else if (alt !== undefined) this.give({ ...plain(alt), text: '', alt: true });
      else { const how = Number(numbers.split(';')[1]?.split(':')[0] ?? 1) - 1, name = simple ? NAMED[simple] : NAMED[end!] ?? NAMED[numbers.split(';')[0] + end!]; if (name) this.give(key(name, '', { shift: !!(how & 1) || end === 'Z', alt: !!(how & 2), ctrl: !!(how & 4) })); }
    }
  }
  /**
   * Whether the terminal's background is dark, if it says. Every terminal answers the second question, so one that does not know the first
   * is not waited for.
   */
  async dark(patience = 250): Promise<boolean | null> {
    const said = await new Promise<string>((done) => { let all = ''; const enough = setTimeout(() => done(all), patience); this.asked = (reply) => { all += reply; if (!reply.startsWith('\x1b]')) { clearTimeout(enough); done(all); } }; this.io.out.write('\x1b]11;?\x1b\\\x1b[c'); }); this.asked = null;
    const m = /rgba?:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)/i.exec(said); if (!m) return null; const [r, g, b] = m.slice(1).map((v) => parseInt(v, 16) / (16 ** v.length - 1)) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
  }
}

/** Lines from a pipe or a file, one at a time. Undefined when there are no more. */
export class Lines {
  private readonly each: AsyncIterator<string>;
  constructor(io: Io) { this.each = (async function* () { let left = ''; for await (const chunk of io.in.setEncoding('utf8')) { left += chunk; const all = left.split(/\r?\n/); left = all.pop()!; yield* all; } if (left) yield left; })(); }
  async next(): Promise<string | undefined> { return (await this.each.next()).value as string | undefined; }
}
