/** The same session in plain lines: for a pipe, a file, a screen reader, or a terminal that cannot be drawn on. */
import { Lines, Stopped } from '../keys.ts';
import type { Terminal } from '../terminal.ts';
import type { Pictured } from './pictures.ts';
import type { Act, Asked, End, Heard, Learn, Stage, Taught } from './session.ts';
import { told, type Told } from './told.ts';

/** What a letter alone on its line does, once an answer was told. */
const ACTS: Record<string, Act> = { '': 'next', r: 'right', b: 'bad', a: 'ask', l: 'lesson', q: 'stop' };

export class PlainStage implements Stage {
  private readonly t: Terminal; private readonly lines: Lines; private readonly explained = new Set<string>(); private last: Told['result'] | null = null; readonly draft = '';
  /** Whoever sits at it goes on when they are ready. In a pipe every line is an answer. */ readonly person: boolean;
  constructor(t: Terminal) { this.t = t; this.lines = new Lines(t.io); this.person = !!t.io.in.isTTY; }
  close() { this.t.io.in.pause(); }
  private print(text: string, before = '') { this.t.fit(text, this.t.measure - before.length).forEach((l, i) => this.t.line((i ? ' '.repeat(before.length) : before) + l)); }
  /** Said the first time only. */
  private explain(text: string) { if (!this.explained.has(text)) this.t.fit(text).forEach((l) => this.t.line(this.t.dim(l))); this.explained.add(text); }
  /** What they typed. Shown as well when it came from a file, so that what is printed can be read on its own. */
  private async read(): Promise<string> { this.t.write('› '); const said = await this.lines.next(); if (said === undefined) { this.t.line(); throw new Stopped(); } if (!this.person || !this.t.io.out.isTTY) this.t.line(said); return said; }

  async ask({ put: p, hint, note }: Asked): Promise<Heard> {
    const { t } = this, from = performance.now(); if (note || hint) this.print(note || hint);
    else {
      this.print(p.prompt); if (p.before) this.print(p.before, '  '); if (p.kind === 'spell') t.line('  ' + [...p.word].join(' ')); if (p.kind === 'estimate') t.line(`  ${p.low.toLocaleString('en-US', { useGrouping: p.unit !== 'year' })} to ${p.high.toLocaleString('en-US', { useGrouping: p.unit !== 'year' })} ${p.unit === 'year' ? '' : p.unit}`.trimEnd());
      [...p.choices.map((c) => c.text), ...p.items].forEach((c, i) => this.print(c, `  ${i + 1}  `)); if (p.kind === 'place') t.line('  Latitude and longitude, like 48.9 N, 2.3 E');
      this.explain('? for a hint. An empty line if you don’t know.');
    }
    const said = await this.read(), took = Math.round(performance.now() - from); if (said.trim() === '?') return { hint: true, draft: '' }; return said.trim() ? { typed: said, took } : { given: { text: '', how: 'gave_up' }, took };
  }
  wait<T>(work: Promise<T>) { return work; }
  async tell(it: Told, _idea: Pictured | null): Promise<Act> {
    // Nobody can be shown a better sentence later, so it is waited for; but not for long.
    if (!this.last && it.later) await Promise.race([it.later, new Promise((r) => setTimeout(r, 2500))]);
    if (this.last !== it.result) { this.last = it.result; this.t.line(); told(this.t, it).forEach((l) => this.t.line(l)); }
    const done = (act: Act) => { if (act === 'next' || act === 'stop' || act === 'bad') this.last = null; return act; }; if (!this.person) return done('next');
    const open = () => it.result.outcome !== 'right' && !it.gaveUp, keys = `Enter to go on. ${open() ? 'r if you were right, ' : ''}b for a bad question, a to ask about it, l for the lesson, q to stop.`;
    for (this.explain(keys); ;) { const act = ACTS[(await this.read()).trim().toLowerCase()]; if (act && (act !== 'right' || open())) return done(act); this.print(keys); }
  }
  async teach({ title, says, known, note }: Learn): Promise<Taught> {
    const from = performance.now(); if (note) this.print(note); this.t.line(this.t.bold(title)); for (const s of says) { this.t.line(); this.print(s); }
    // Said every time: a line to type on right after a lesson would look like a question.
    if (this.person) { this.t.line(this.t.dim(`Enter when you have it.${known ? ' k if you know it already.' : ''}`)); const said = (await this.read()).trim().toLowerCase(); if (said === 'q') throw new Stopped(); if (said === 'k' && known) return { do: 'known', took: 0 }; }
    return { do: 'learned', took: Math.round(performance.now() - from) };
  }
  async line(ask: string) { this.t.line(ask); return (await this.read()).trim() || null; }
  async stream(from: AsyncIterable<string>) { let all = ''; for await (const bit of from) all += bit; this.print(all.trim()); }
  note(text: string) { this.print(text); }
  async enter() { return this.person && (await this.read()).trim().toLowerCase() !== 'q'; }
  turn() { this.t.line(); }
  async end({ heading, notes, offer }: End) {
    this.t.line(this.t.bold(heading)); notes.forEach((n) => this.print(n)); if (!offer || !this.person) return false;
    this.print(`Enter to ${offer}, q to stop.`); const on = await this.enter(); if (on) this.t.line(); return on;
  }
}
