/** A terminal to run `scry` in without one: keys go in, and what is on the screen can be read back. */
import { PassThrough, Writable } from 'node:stream';
import { widthOf, type Io } from '../src/cli/terminal.ts';

export interface Pretend {
  io: Io;
  /** Press these, or pipe them in. */ type(text: string): void;
  /** Nothing more will be typed. */ end(): void;
  resize(cols: number, rows: number): void;
  /** What can be seen now. */ screen(): string;
  /** That, and everything that has scrolled away. */ all(): string;
  /** Every letter that was printed, codes and all. */ printed(): string;
  /** What was said beside the output. */ notes(): string;
  /** Characters that did not fit on their line. */ readonly lost: number;
  /** Whether there is a caret to type at. */ readonly caret: boolean;
  /** Waits until this can be seen. */ sees(text: string | RegExp, ms?: number): Promise<string>;
}

const CODE = /\x1b\[([0-9;?:<=>]*)([A-Za-z])|\x1b\]([^\x07\x1b]*)(?:\x07|\x1b\\)|[\s\S]/gu;
export function terminal({ tty = false, cols = 80, rows = 24, env = {}, input }: { tty?: boolean; cols?: number; rows?: number; env?: Record<string, string>; input?: string } = {}): Pretend {
  const lines: string[][] = [[]], /** One that is read a line at a time turns every new line into a return as well. */ raw = tty && env.TERM !== 'dumb'; let row = 0, col = 0, printed = '', notes = '', lost = 0, caret = true;
  const top = () => Math.max(0, lines.length - out.rows!), line = () => (lines[row] ??= []);
  const read = (text: string) => {
    printed += text;
    for (const [all, numbers = '', end, asked] of text.matchAll(CODE)) {
      const n = Number(numbers) || 1;
      if (asked === '11;?') { from.write('\x1b]11;rgb:0c0c/0c0c/0d0d\x1b\\'); continue; } if (asked !== undefined) continue;
      if (end) switch (end) {
        case 'A': row = Math.max(top(), row - n); break; case 'B': row = Math.min(lines.length - 1, row + n); break; case 'C': col += n; break;
        case 'K': line().length = Math.min(line().length, col); break; case 'J': line().length = Math.min(line().length, col); lines.length = row + 1; break;
        case 'c': from.write('\x1b[?62c'); break; case 'h': case 'l': if (numbers === '?25') caret = end === 'h'; break; case 'm': break; default: throw new Error(`a code this terminal does not know: ${JSON.stringify(all)}`);
      } else if (all === '\r') col = 0; else if (all === '\n') { row++; if (row >= lines.length) lines.push([]); if (!raw) col = 0; }
      else { const wide = widthOf(all); if (tty && col + wide > out.columns!) { lost++; continue; } const l = line(); while (l.length < col) l.push(' '); if (!wide) { l[col - 1] = (l[col - 1] ?? '') + all; continue; } l[col++] = all; if (wide === 2) l[col++] = ''; }
    }
  };
  const from = new PassThrough() as Io['in'] & PassThrough, out = new Writable({ write: (chunk, _, done) => { read(String(chunk)); done(); } }) as Io['out'], err = new Writable({ write: (chunk, _, done) => { notes += String(chunk); done(); } }) as Io['err'];
  out.columns = cols; out.rows = rows; if (tty) { from.isTTY = out.isTTY = err.isTTY = true; from.setRawMode = () => from; } if (input !== undefined) from.end(input);
  const text = (all: string[][]) => all.map((l) => l.join('').trimEnd()).join('\n');
  const it: Pretend = {
    io: { env: { LANG: 'en_US.UTF-8', ...(tty ? { TERM: 'xterm-256color', COLORTERM: 'truecolor' } : {}), ...env }, in: from, out, err }, type: (t) => void from.write(t), end: () => void from.end(),
    resize: (c, r) => { out.columns = c; out.rows = r; out.emit('resize'); }, screen: () => text(lines.slice(top())), all: () => text(lines), printed: () => printed, notes: () => notes, get lost() { return lost; }, get caret() { return caret; },
    async sees(what, ms = 9000) { for (const end = Date.now() + ms; ;) { const now = it.screen(); if (typeof what === 'string' ? now.includes(what) : what.test(now)) return now; if (Date.now() > end) throw new Error(`never saw ${what}. The screen:\n${now}\nBeside it:\n${notes}`); await new Promise((r) => setTimeout(r, 15)); } },
  };
  return it;
}
