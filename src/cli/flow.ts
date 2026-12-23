/** Words that arrive bit by bit, printed as they come and broken between words. */
import { widthOf, type Terminal } from './terminal.ts';

export class Flow {
  private readonly t: Terminal; private word = ''; private col = 0; private gap = false;
  constructor(t: Terminal) { this.t = t; }
  add(text: string) { for (const c of text) if (c === ' ' || c === '\n') { this.put(); if (c === '\n') { this.t.write('\n'); this.col = 0; } this.gap = c === ' ' && this.col > 0; } else this.word += c; }
  end() { this.put(); if (this.col) this.t.write('\n'); this.col = 0; }
  private put() {
    if (!this.word) return; const [word] = this.t.fit(this.word, Infinity), n = widthOf(word!), fits = this.col + (this.gap ? 1 : 0) + n <= this.t.measure; this.word = '';
    if (this.col && !fits) { this.t.write('\n'); this.col = 0; } else if (this.gap) { this.t.write(' '); this.col++; } this.gap = false; this.t.write(word!); this.col += n;
  }
}
