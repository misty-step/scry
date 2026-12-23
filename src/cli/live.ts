/** The last few lines on the screen, which can still change. What is finished stays above them, where anyone can scroll back to it. */
import { widthOf, type Terminal } from './terminal.ts';

export class Live {
  private readonly t: Terminal; private shown: string[] = []; private row = 0; private readonly resized = () => { this.wide = 0; }; private wide: number;
  constructor(t: Terminal) { this.t = t; this.wide = t.width; t.io.out.on?.('resize', this.resized); }

  /** Show these lines in place of the last ones. The caret goes to `at`, or is hidden. */
  draw(lines: string[], at?: { row: number; col: number }) {
    const { t } = this, room = t.height - 1; if (lines.length > room) { const lost = lines.length - room; lines = lines.slice(lost); if (at) at = { row: Math.max(0, at.row - lost), col: at.col }; }
    let out = '\x1b[?2026h\x1b[?25l\x1b[?7l', row = this.row; const go = (to: number) => { out += to < row ? `\x1b[${row - to}A` : to > row ? `\x1b[${to - row}B` : ''; row = to; };
    if (this.wide !== t.width) { const w = t.width, high = this.shown.slice(0, this.row).reduce((n, l) => n + Math.max(1, Math.ceil(widthOf(l) / w)), 0); out += `\r${high ? `\x1b[${high}A` : ''}\x1b[J`; row = 0; this.shown = []; this.wide = w; }   // the lines have wrapped anew: begin again
    lines.forEach((line, i) => {
      if (i < this.shown.length) { if (this.shown[i] === line) return; go(i); out += `\r${line}\x1b[K`; } else { if (i) { go(i - 1); out += '\r\n'; row = i; } out += `\r${line}\x1b[K`; }
    });
    if (this.shown.length > lines.length) { go(Math.max(0, lines.length - 1)); out += lines.length ? '\r\n\x1b[J\x1b[A' : '\r\x1b[J'; }
    if (at) { go(at.row); out += `\r${at.col ? `\x1b[${at.col}C` : ''}\x1b[?25h`; }
    this.shown = [...lines]; this.row = row; t.write(out + '\x1b[?7h\x1b[?2026l');
  }
  /** Leave everything as it is and go on below. */
  leave() { if (this.shown.length) { const down = this.shown.length - 1 - this.row; this.t.write(`${down > 0 ? `\x1b[${down}B` : ''}\r\n`); } this.shown = []; this.row = 0; }
  /** Take it all away. */
  clear() { if (this.shown.length) this.t.write(`${this.row ? `\x1b[${this.row}A` : ''}\r\x1b[J`); this.shown = []; this.row = 0; }
  end() { this.t.io.out.off?.('resize', this.resized); }
}
