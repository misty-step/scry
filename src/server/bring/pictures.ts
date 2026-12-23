/** Pictures and sounds that come along. What is wanted is written down with the notes; the bytes follow, a few at a time, straight from the package into storage. */
import { sameId, shows, sniff, store } from './file.ts';
import type { Hand } from './hand.ts';
import { among, pour } from './many.ts';
import { lose } from './tally.ts';

/** One file in what they sent. `mark` tells it from any other: its hash, or its size and checksum. */
export interface Media { name: string; size: number; packed: number; mark: string; bytes(most: number): Promise<Uint8Array>; /** All of it, when it cannot be fetched later. */ here?: Uint8Array }
const HEAVY = 25 << 20;

/** What a batch of notes asks for: IDs now, files later. A `file` row of no size is a promise to fetch it. */
export class Wants {
  private files = new Map<string, unknown[]>(); private attached: unknown[][] = [];
  constructor(private readonly h: Hand) {}
  async file(m: Media): Promise<string> {
    const { owner, plan, ctx } = this.h, id = await sameId('f', owner, m.mark); if (this.files.has(id)) return id;
    if (m.here) { const type = sniff(m.here); await store(ctx.env, id, m.here, type); this.files.set(id, [id, owner, m.name.slice(0, 200), type, m.here.length, plan.now]); }
    else this.files.set(id, [id, owner, m.name.slice(0, 200), '', 0, plan.now]);
    return id;
  }
  async attach(idea: string, m: Media): Promise<void> { this.attached.push([idea, await this.file(m), this.h.owner]); }
  async writes(): Promise<D1PreparedStatement[]> {
    const { db, tally } = this.h, ids = [...this.files.keys()], known = ids.length ? new Set((await among<{ id: string }>(db, 'SELECT id FROM file WHERE id IN (SELECT value FROM json_each(?1))', ids)).map((f) => f.id)) : new Set<string>();
    for (const [id, row] of this.files) if (!known.has(id)) tally[row[4] ? 'media' : 'pictures']++;
    return [...pour(db, 'file', ['id', 'owner', 'name', 'type', 'size', 'created_at'], [...this.files.values()]), ...pour(db, 'attached', ['idea', 'file', 'owner'], this.attached)];
  }
}

/** Fetch what was promised, six at a time: a Worker keeps no more than six conversations going at once. True when nothing is left to fetch. */
export async function pictures(h: Hand, find: (name: string) => Media | undefined): Promise<boolean> {
  const { db, owner, plan, tally, ctx, b } = h, some = async () => (await db.prepare('SELECT id, name FROM file WHERE owner=? AND created_at=? AND size=0 LIMIT 600').bind(owner, plan.now).all<{ id: string; name: string }>()).results;
  let set: D1PreparedStatement[] = [], saved = Date.now();
  for (let list = await some(); list.length; list = await some()) for (let i = 0; i < list.length; i += 6) {
    const six = list.slice(i, i + 6);
    await Promise.all(six.map(async ({ id, name }) => {
      const m = find(name), drop = (why: 'missing' | 'heavy' | 'format') => { lose(tally, why, name); set.push(db.prepare('DELETE FROM file WHERE id=? AND size=0').bind(id), db.prepare('DELETE FROM attached WHERE file=? AND owner=?').bind(id, owner)); };
      if (!m) return drop('missing'); if (m.size > HEAVY || m.packed > HEAVY) return drop('heavy');
      const bytes = await m.bytes(HEAVY + 1).catch(() => null); if (!bytes?.length) return drop('missing');
      const type = sniff(bytes); if (!shows(type)) return drop('format');
      await store(ctx.env, id, bytes, type); tally.media++; set.push(db.prepare('UPDATE file SET type=?, size=? WHERE id=?').bind(type, bytes.length, id));
    }));
    b.done = Math.min(b.of, b.done + six.length); b.doing = `Adding pictures and sounds, ${b.done.toLocaleString('en-US')} of ${b.of.toLocaleString('en-US')}`;
    if (Date.now() - saved > 1000 || h.late || i + 6 >= list.length) { await h.save(set); set = []; saved = Date.now(); if (h.late) return false; }
  }
  return true;
}
