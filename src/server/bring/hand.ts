/** What a reader of any kind of file works with: where it had got to, what it has counted, and one way to write that never does anything twice. */
import { Fault, json, newId, type Ctx, type IdKind } from '../env.ts';
import type { Bytes } from './bytes.ts';
import { none, type Tally } from './tally.ts';

export interface Brought { id: string; owner: number; kind: string; name: string; file: string; state: 'waiting' | 'running' | 'done' | 'failed'; doing: string; done: number; of: number; plan: string; tally: string; error: string; job: string; event: number; created_at: number; ended_at: number }
/** What was asked for, and how far it has come. Each reader adds what it needs. */
export interface Plan { into?: string; now: number; actor: string; tz: string; phase?: string; /** Topics this import made, and ideas it put in topics that were there before. */ made: string[]; added: string[]; [more: string]: unknown }

/** Let whoever else is waiting go first. Thousands of notes in one breath would hold up every page being served from the same place. */
export const breathe = () => new Promise<void>((ok) => setTimeout(ok, 4));

/** Taking them back out has to fit in one row of history, so a topic that was here before is given only so many at a time. */
export const MOST = 20_000;
export function roomFor(plan: Plan, n: number): void { if (plan.into && n > MOST) throw new Fault('too_much', `That is ${n.toLocaleString('en-US')} ideas, too many to put into one topic.`, 'Bring the file in by itself, and it gets topics of its own.'); }

export class Hand<P extends Plan = Plan> {
  plan: P; tally: Tally; private until: number;
  constructor(readonly ctx: Ctx, readonly b: Brought, readonly file: Bytes, turn: number) { this.plan = { made: [], added: [], now: b.created_at, actor: 'you', tz: ctx.tz, ...json(b.plan, {}) } as unknown as P; this.tally = { ...none(), ...json<Partial<Tally>>(b.tally, {}) }; this.until = Date.now() + turn; }
  get db() { return this.ctx.db; }
  get owner() { return this.ctx.owner; }
  /** A new name. They come in order, so that rows written together lie together: scattered, half a million of them would each touch another page of a large library, and take three times as long. */
  id(kind: IdKind): string { const s = (this.names[kind] ??= { of: newId(kind), n: 0 }); return s.of + (s.n++).toString(32).padStart(5, '0'); }
  private names: Partial<Record<IdKind, { of: string; n: number }>> = {};
  /** When imports were taken out again. What went with one comes back with its file. What someone deleted by itself stays deleted. */
  takenOut(): Promise<Set<number>> { return (this.outs ??= this.db.prepare(`SELECT undone_at FROM event WHERE owner=? AND op='import' AND undone_at>0`).bind(this.owner).all<{ undone_at: number }>().then((r) => new Set(r.results.map((x) => x.undone_at)))); }
  private outs?: Promise<Set<number>>;
  /** An idea in a topic that was here before has to be taken out by itself. */
  adds(idea: string, topic: string): void { if (!this.plan.made.includes(topic)) this.plan.added.push(idea); }
  /** Time to stop and let the next turn carry on. */
  get late() { return Date.now() > this.until; }
  async say(doing: string, done?: number, of?: number): Promise<void> { Object.assign(this.b, { doing, done: done ?? this.b.done, of: of ?? this.b.of }); await this.save([]); }
  /** Write, and move the bookmark in the same breath: a crash between the two cannot happen, so nothing is lost or counted twice. */
  async save(statements: D1PreparedStatement[]): Promise<void> {
    const { b } = this;
    await this.db.batch([...statements, this.db.prepare(`UPDATE brought SET plan=?, tally=?, doing=?, done=?, "of"=?, kind=? WHERE id=?`).bind(JSON.stringify(this.plan), JSON.stringify(this.tally), b.doing, b.done, b.of, b.kind, b.id)]);
  }
}
