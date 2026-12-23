/** What this terminal can show, and text made to fit it. Everything the command prints goes through here. */
import type { Readable, Writable } from 'node:stream';
import type { Ink } from '../shared/ink.ts';

export interface Io {
  env: Record<string, string | undefined>;
  in: Readable & { isTTY?: boolean; setRawMode?(on: boolean): unknown };
  out: Writable & { isTTY?: boolean; columns?: number; rows?: number };
  err: Writable & { isTTY?: boolean };
}
type Rgb = readonly [number, number, number];
/** The topics' colours on a dark and on a light page, as in tokens.css; then the nearest of 256; then of 16. */
const INKS: Record<Ink, readonly [dark: Rgb, light: Rgb, dark256: number, light256: number, plain: number]> = {
  vermilion: [[255, 100, 67], [217, 51, 15], 203, 160, 31], ultramarine: [[139, 160, 255], [47, 79, 216], 111, 26, 34], viridian: [[65, 207, 160], [10, 119, 88], 79, 29, 32],
  ochre: [[240, 173, 58], [154, 91, 0], 215, 94, 33], magenta: [[255, 120, 178], [187, 29, 104], 211, 125, 35], violet: [[176, 149, 255], [106, 64, 207], 141, 62, 95],
};
const GREY: readonly [Rgb, Rgb, number, number] = [[150, 150, 158], [98, 98, 106], 247, 242];

export class Terminal {
  readonly io: Io;
  /** 0 none, 4 the sixteen named ones, 8 a palette of 256, 24 any */
  readonly color: 0 | 4 | 8 | 24;
  readonly unicode: boolean;
  /** Whether what was printed can be printed over, and keys arrive one by one. */
  readonly live: boolean;
  /** Set once the terminal has said what its background is. */
  dark: boolean;
  constructor(io: Io) {
    this.io = io; const { env, out } = io, tty = !!out.isTTY && env.TERM !== 'dumb', locale = env.LC_ALL || env.LC_CTYPE || env.LANG || '';
    const forced = env.FORCE_COLOR === undefined ? null : ({ 0: 0, false: 0, 1: 4, 2: 8, 3: 24 } as Record<string, 0 | 4 | 8 | 24>)[env.FORCE_COLOR] ?? 4;
    this.color = env.NO_COLOR ? 0 : forced ?? (!tty ? 0 : /truecolor|24bit/i.test(env.COLORTERM ?? '') || env.WT_SESSION ? 24 : /256|kitty|ghostty|foot|alacritty/.test(env.TERM ?? '') ? 8 : 4);
    // A file or a pipe takes whatever it is given. A terminal that does not say it reads UTF-8 gets plain letters.
    this.unicode = !tty || /utf-?8/i.test(locale) || !!env.WT_SESSION;
    this.live = tty && !!io.in.isTTY && !!io.in.setRawMode;
    const back = Number(env.COLORFGBG?.split(';').at(-1)); this.dark = Number.isInteger(back) ? back < 7 || back === 8 : true;
  }
  get width() { return Math.max(24, (this.io.out.isTTY && this.io.out.columns) || Number(this.io.env.COLUMNS) || 80); }
  get height() { return Math.max(8, (this.io.out.isTTY && this.io.out.rows) || Number(this.io.env.LINES) || 24); }
  /** As wide as a line of reading may be. */
  get measure() { return Math.min(this.width - 2, 88); }

  /** Text as lines of at most `width`. Coloured afterwards. */
  fit(text: string, width = this.measure) { return wrap(this.unicode ? text : ascii(text), width); }
  write(text: string) { this.io.out.write(this.unicode ? text : ascii(text)); }
  line(text = '') { this.write(text + '\n'); }
  /** For someone watching, never for whatever reads the output. */
  note(text: string) { this.io.err.write((this.unicode ? text : ascii(text)) + '\n'); }

  private sgr(on: string, off: string, text: string) { return this.color && text ? `\x1b[${on}m${text}\x1b[${off}m` : text; }
  bold(text: string) { return this.sgr('1', '22', text); }
  italic(text: string) { return this.sgr('3', '23', text); }
  under(text: string) { return this.sgr('4', '24', text); }
  dim(text: string) { return this.color === 24 ? this.sgr(`38;2;${GREY[this.dark ? 0 : 1].join(';')}`, '39', text) : this.color === 8 ? this.sgr(`38;5;${GREY[this.dark ? 2 : 3]}`, '39', text) : this.sgr('2', '22', text); }
  tint(ink: Ink | undefined, text: string) { const c = INKS[ink ?? 'vermilion'] ?? INKS.vermilion; return this.color === 24 ? this.sgr(`38;2;${c[this.dark ? 0 : 1].join(';')}`, '39', text) : this.color === 8 ? this.sgr(`38;5;${c[this.dark ? 2 : 3]}`, '39', text) : this.sgr(String(c[4]), '39', text); }
}

// ── Text ─────────────────────────────────────────────────────────────────────

const CODES = /\x1b\[[0-9;:?]*[A-Za-z]/g, WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u, NONE = /[\p{Mn}\p{Me}\p{Cf}]/u;
/** How many columns text takes. */
export function widthOf(text: string): number { const bare = text.replace(CODES, ''); if (/^[\x20-\x7e]*$/.test(bare)) return bare.length; let n = 0; for (const c of bare) n += c < '\u0300' ? 1 : NONE.test(c) ? 0 : WIDE.test(c) ? 2 : 1; return n; }
/** Cut to fit, with an ellipsis if something was lost. */
export function cut(text: string, width: number): string {
  if (widthOf(text) <= width) return text;
  let out = '', n = 0; for (const c of text) { const w = widthOf(c); if (n + w > width - 1) break; out += c; n += w; } return out.trimEnd() + '…';
}
export const pad = (text: string, width: number) => text + ' '.repeat(Math.max(0, width - widthOf(text)));
/** Lines no wider than `width`, broken between words where there are any. Text is wrapped first and coloured after. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.replace(/\t/g, '  ').split('\n')) {
    let line = '', n = 0;
    for (const word of paragraph.split(/(?<=[ \u3000-\u9fff])/u)) {
      const w = widthOf(word.trimEnd()); if (n + w > width && n) { out.push(line.trimEnd()); line = ''; n = 0; }
      if (w <= width) { line += word; n += widthOf(word); continue; }
      for (const c of word) { const k = widthOf(c); if (n + k > width) { out.push(line); line = ''; n = 0; } line += c; n += k; }                  // one word longer than a line
    }
    out.push(line.trimEnd());
  }
  return out;
}

const PLAIN: Record<string, string> = { '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...', '–': '-', '—': '-', '−': '-', '●': '*', '○': 'o', '◐': '+', '›': '>', '▸': '>', '·': '-', '•': '-', '→': '->', '←': '<-', '↑': 'up', '↓': 'down', '×': 'x', '÷': '/', '≈': '~', '≤': '<=', '≥': '>=', '½': '1/2', '¼': '1/4', '¾': '3/4', '€': 'EUR ', '£': 'GBP ', '\u00a0': ' ', '\u202f': ' ' };
/** Letters every terminal has. */
export const ascii = (text: string) => text.replace(/[^\x00-\x7f]/gu, (c) => PLAIN[c] ?? (/[\u2800-\u28ff]/.test(c) ? ' .:-=+*#@'[ones(c.charCodeAt(0) - 0x2800)]! : c.normalize('NFKD').replace(/[^\x00-\x7f]/g, '') || (NONE.test(c) ? '' : '?')));
const ones = (n: number) => { let k = 0; for (; n; n &= n - 1) k++; return k; };
