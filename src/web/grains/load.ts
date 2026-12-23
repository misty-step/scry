import { at } from '../lib/mount';
import { GRAIN_BYTES, readGrains, seedOf, type GrainSet } from './set';

export type Mode = 'ink' | 'glow';
const FULL = 11_000, SHELF = 'grains-1';
const kept = new Map<string, Promise<GrainSet | null>>();
interface Want { id: string; done(set: GrainSet | null): void }
const wants = new Map<string, Want[]>();

/** A picture's grains. Pictures asked for together travel together, and are kept on the device. */
export function grains(id: string, mode: Mode, n = FULL): Promise<GrainSet | null> {
  const key = `${id}.${mode}.${n}`, had = kept.get(key);
  if (had) { kept.delete(key); kept.set(key, had); return had; }
  const made = (async () => {
    const shelf = 'caches' in window ? await caches.open(SHELF).catch(() => null) : null, name = at('grains-kept/' + key), old = await shelf?.match(name);
    if (old) return readGrains(await old.arrayBuffer(), Infinity, seedOf(id));
    const set = await new Promise<GrainSet | null>((done) => { const group = `${mode}.${n}`, list = wants.get(group); if (list) list.push({ id, done }); else { wants.set(group, [{ id, done }]); setTimeout(() => void fetchAll(mode, n, shelf), 12); } });
    if (!set) kept.delete(key);
    return set;
  })();
  kept.set(key, made);
  if (kept.size > 600) kept.delete(kept.keys().next().value!);
  return made;
}

async function fetchAll(mode: Mode, n: number, shelf: Cache | null) {
  const group = `${mode}.${n}`, all = wants.get(group) ?? []; wants.delete(group);
  for (let i = 0; i < all.length; i += n > 3000 ? 6 : 40) void (async (some: Want[]) => {
    try {
      const r = await fetch(at(`api/v2/grains?mode=${mode}&n=${n}&ids=${some.map((w) => w.id).join(',')}`)); if (!r.ok) throw new Error(String(r.status));
      const buffer = await r.arrayBuffer(), view = new DataView(buffer); let from = 0;
      for (const w of some) {
        const size = view.getUint32(from, true) * GRAIN_BYTES, bytes = buffer.slice(from + 4, from + 4 + size); from += 4 + size;
        w.done(size ? readGrains(bytes, Infinity, seedOf(w.id)) : null);
        if (size) void shelf?.put(at(`grains-kept/${w.id}.${group}`), new Response(bytes));
      }
    } catch { for (const w of some) w.done(null); }
  })(all.slice(i, i + (n > 3000 ? 6 : 40)));
}
