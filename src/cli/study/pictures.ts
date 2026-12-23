/** Fetches the engraving of an idea and sets it for the room there is. */
import type { IdeaCard } from '../../shared/types.ts';
import { bytes, type Api } from '../api.ts';
import { engraved, lettered, readGrains, seedOf, type Dots, type GrainSet } from '../picture.ts';
import type { Terminal } from '../terminal.ts';

export type Pictured = Pick<IdeaCard, 'id' | 'picture' | 'glyph'>;
const GRAIN = 6;

export class Pictures {
  private readonly api: Api; private readonly t: Terminal; private readonly kept = new Map<string, Promise<GrainSet | null>>();
  constructor(api: Api, t: Terminal) { this.api = api; this.t = t; }
  /** All of its grains, or only the first few for a small one. Null when there is no such picture, or no connection. */
  grains(id: string, n = 11_000): Promise<GrainSet | null> {
    const key = `${id}.${n}`, had = this.kept.get(key); if (had) return had;
    const made = (async () => {
      const r = await this.api.send('GET', `api/v2/grains?mode=${this.t.dark ? 'glow' : 'ink'}&n=${n}&ids=${id}`), b = await bytes(r); if (r.statusCode !== 200 || b.length < 4) return null;
      const count = b.readUInt32LE(0); return count ? readGrains(new Uint8Array(b.subarray(4, 4 + count * GRAIN)).buffer, Infinity, seedOf(id)) : null;
    })().catch(() => null);
    this.kept.set(key, made); return made;
  }
  /** Its picture, or its letter while there is none. Null for letters this font does not have. */
  async dots(idea: Pictured, w: number, h: number): Promise<Dots | null> {
    const g = idea.picture ? await this.grains(idea.picture, w * h > 3000 ? 11_000 : 4000) : null; return g ? engraved(g, w, h) : idea.glyph ? lettered(idea.glyph, w, h) : null;
  }
}
