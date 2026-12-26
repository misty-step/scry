/**
 * What someone did, on its way to the server. Written down first, sent in order, kept until the server has it:
 * through a tunnel, a closed app or a flat battery. The same key twice is one answer, so sending again is always safe.
 */
export type Errand = 'learned' | 'answer' | 'overrule' | 'doubt' | 'archive' | 'make_lesson';
export interface Entry {
  key: string; n: number; who: string; op: Errand; input: Record<string, unknown>;
  /** The key of the answer this is about. Its ID is only known once that has arrived. */ of?: string;
  at: number;
  /** It could not go when it was done, so the server is told when that was. */ waited?: boolean;
  tries?: number;
}
/** Where entries survive the app being closed. */
export interface Shelf { all(): Promise<Entry[]>; put(e: Entry): Promise<void>; drop(key: string): Promise<void> }
export interface Sent<T> {
  /** What the server said, whenever that turns out to be. Rejects only when it refused for good. */ done: Promise<T>;
  /** Settles as soon as it is clear that this has to wait. */ waits: Promise<void>;
}
interface Hope { done(out: unknown): void; fail(why: unknown): void; waits(): void }
export interface OutboxNeeds {
  shelf: Shelf; now(): number;
  /** Whose device this is right now. Nobody else's answers are ever sent. */ who(): string;
  send(op: Errand, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  /** Milliseconds before someone is told that an answer has to wait. */ patience?: number;
}

const PAUSES = [2, 5, 15, 30, 60], TOO_OLD = 21 * 86_400_000;
/** No network, signed out, a plan that has ended, too fast, or something broken on the server: worth trying again. Anything else was refused. */
const later = (e: unknown) => { const status = (e as { status?: number })?.status ?? 0; return status === 0 || status === 401 || status === 402 || status === 408 || status === 429 || status >= 500; };

export class Outbox {
  private list: Entry[] = []; private hopes = new Map<string, Hope>(); private ids = new Map<string, string>();
  private busy = false; private fails = 0; private count = 0; private timer: ReturnType<typeof setTimeout> | undefined;
  private late: unknown[] = []; private ears = new Set<(answers: unknown[]) => void>(); private watchers = new Set<() => void>();
  /** Settles once what an earlier visit left behind is known. */
  readonly ready: Promise<void>;
  constructor(private need: OutboxNeeds) { this.ready = this.open(); void this.ready.then(() => this.run()); }

  /** Pick up what an earlier visit could not send. */
  private async open(): Promise<void> {
    const old = await this.need.shelf.all().catch(() => []), here = new Set(this.list.map((e) => e.key));
    for (const e of old) { if (this.need.now() - e.at > TOO_OLD) void this.need.shelf.drop(e.key); else if (!here.has(e.key)) this.list.push(e); }
    this.tell();
  }
  /** Do something now if there is a connection, and as soon as there is one if not. */
  post<T>(op: Errand, input: Record<string, unknown>, o: { key: string; of?: string }): Sent<T> {
    const e: Entry = { key: o.key, n: this.next(), who: this.need.who(), op, input: { ...input }, at: this.need.now(), ...(o.of ? { of: o.of } : {}) };
    let hope!: Hope; const done = new Promise<T>((yes, no) => { hope = { done: yes as (out: unknown) => void, fail: no, waits: () => {} }; }), waits = new Promise<void>((yes) => { hope.waits = yes; });
    done.catch(() => {}); const slow = setTimeout(() => hope.waits(), this.need.patience ?? 8000); void done.finally(() => clearTimeout(slow)).catch(() => {});
    this.hopes.set(e.key, hope); this.list.push(e); void this.need.shelf.put(e); this.tell(); void this.run();
    return { done, waits };
  }
  /** Try again now: the network came back, or the app did. */
  nudge() { void this.run(); }
  /** Still on this device. */
  has(key: string) { return this.list.some((e) => e.key === key); }
  /** How many answers wait to be read. */
  waiting = () => this.mine().filter((e) => e.op === 'answer' && e.waited).length;
  /** Signing out would also lose lessons, corrections and other changes queued on this device. */
  unsent() {
    const pending = this.mine().filter((e) => e.waited), answers = pending.filter((e) => e.op === 'answer').length;
    return { answers, changes: pending.length - answers };
  }
  /** Told when answers that had to wait have been read. */
  onRead(f: (answers: unknown[]) => void) { this.ears.add(f); return () => { this.ears.delete(f); }; }
  subscribe = (f: () => void) => { this.watchers.add(f); return () => { this.watchers.delete(f); }; };

  private next() { return Math.max(this.need.now(), ...this.list.map((e) => e.n + 1), ++this.count); }
  private mine() { const who = this.need.who(); return this.list.filter((e) => e.who === who).sort((a, b) => a.n - b.n); }
  private tell() { for (const f of this.watchers) f(); }
  private async remove(e: Entry) { this.list = this.list.filter((x) => x !== e); this.hopes.delete(e.key); await this.need.shelf.drop(e.key); this.tell(); }

  private async run(): Promise<void> {
    if (this.busy) return; this.busy = true; clearTimeout(this.timer);
    try {
      for (let e = this.mine()[0]; e; e = this.mine()[0]) {
        const hope = this.hopes.get(e.key);
        // What this was about never arrived, so there is nothing left to change.
        if (e.of) { const id = this.ids.get(e.of); if (!id) { await this.remove(e); hope?.fail(new Error('gone')); continue; } e.input.answer = id; delete e.of; }
        try {
          const out = await this.deliver(e); this.fails = 0;
          if (e.op === 'answer') { const id = (out as { id: string }).id; this.ids.set(e.key, id); for (const x of this.list) if (x.of === e.key) { x.input.answer = id; delete x.of; await this.need.shelf.put(x); } if (e.waited) this.late.push(out); }
          await this.remove(e); hope?.done(out);
        } catch (why) {
          if (!later(why)) { await this.remove(e); hope?.fail(why); continue; }
          this.fails++; e.tries = (e.tries ?? 0) + 1;
          // Something only this one trips over must not hold up everything behind it.
          if (((why as { status?: number }).status ?? 0) >= 500 && e.tries % 4 === 0) { e.n = this.next(); for (const x of this.list) if (x.of === e.key) x.n = this.next(); }
          for (const x of this.mine()) { if (!x.waited || x === e) { x.waited = true; void this.need.shelf.put(x); } this.hopes.get(x.key)?.waits(); }
          this.tell(); this.timer = setTimeout(() => void this.run(), PAUSES[Math.min(this.fails, PAUSES.length) - 1]! * 1000); break;
        }
      }
    } finally { this.busy = false; }
    if (this.late.length && !this.waiting()) { const read = this.late; this.late = []; for (const f of this.ears) f(read); }
  }
  private async deliver(e: Entry): Promise<unknown> {
    const stop = new AbortController(), dead = setTimeout(() => stop.abort(), 30_000);
    try { return await this.need.send(e.op, !e.waited ? e.input : e.op === 'answer' ? { ...e.input, at: e.at, via: 'offline' } : e.op === 'learned' ? { ...e.input, at: e.at } : e.input, stop.signal); } finally { clearTimeout(dead); }
  }
}

/** For a browser that keeps nothing, and for tests. */
export function memoryShelf(): Shelf { const kept = new Map<string, Entry>(); return { all: async () => [...kept.values()].map((e) => structuredClone(e)), put: async (e) => { kept.set(e.key, structuredClone(e)); }, drop: async (key) => { kept.delete(key); } }; }
