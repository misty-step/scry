/** People say names; Scry wants IDs. Either will do wherever a topic or an idea is asked for, and a file on this computer wherever one that was sent is. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import { answered, bytes, type Api } from './api.ts';
import { EXIT, Trouble } from './trouble.ts';

interface Shelf { topics: { id: string; title: string; ideas: { id: string; title: string }[] }[] }
const plain = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const ID = /^[a-z]_[a-z0-9]{6,}$/;

export class Names {
  private readonly api: Api; private shelf: Promise<Shelf> | undefined;
  constructor(api: Api) { this.api = api; }
  /** The ID of what someone named: exactly, or the only one that has these words in it. */
  async id(name: string, of: 'topic' | 'idea' | 'any'): Promise<string> {
    if (ID.test(name)) return name; const { topics } = await (this.shelf ??= this.api.call<Shelf>('library', { brief: true, archived: true })), all = [...(of === 'idea' ? [] : topics), ...(of === 'topic' ? [] : topics.flatMap((t) => t.ideas))].filter((x) => x.title), want = plain(name);
    const exact = all.filter((x) => plain(x.title) === want), hits = exact.length ? exact : all.filter((x) => ` ${plain(x.title)}`.includes(` ${want}`)), some = hits.length ? hits : all.filter((x) => want.length > 2 && plain(x.title).includes(want)), what = of === 'any' ? 'topic or idea' : of;
    if (some.length === 1) return some[0]!.id; if (!some.length) throw new Trouble(EXIT.notFound, `You have no ${what} called “${name}”.`, 'Find it with `scry search`, or see them all with `scry library`.');
    throw new Trouble(EXIT.usage, `“${name}” could be ${some.slice(0, 4).map((x) => `“${x.title}” (${x.id})`).join(', ')}${some.length > 4 ? ` or ${some.length - 4} more` : ''}.`, 'Say more of its name, or give the ID.');
  }
  /** Every name in an operation's input, as its ID. */
  async resolve(op: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const of = (key: string): 'topic' | 'idea' | 'any' | null => (key === 'topic' || key === 'into' ? 'topic' : key === 'idea' ? 'idea' : key === 'id' || key === 'ids' ? (/topic/.test(op) ? 'topic' : op === 'idea' ? 'idea' : op === 'lesson' ? null : 'any') : null), out = { ...input };
    for (const [key, v] of Object.entries(input)) {
      const kind = of(key); if (kind) out[key] = Array.isArray(v) ? await Promise.all(v.map((n) => this.id(String(n), kind))) : typeof v === 'string' && v ? await this.id(v, kind) : v;
      if (key === 'file' || key === 'files') out[key] = Array.isArray(v) ? await Promise.all(v.map((f) => sent(this.api, String(f)))) : await sent(this.api, String(v));
    }
    return out;
  }
}
/** A path as someone would write it, or null when there is no such file. */
export function fileAt(name: string): string | null { const path = resolve(name.replace(/^~(?=\/)/, homedir())); try { return existsSync(path) && statSync(path).isFile() ? path : null; } catch { return null; } }
/** A file on this computer, sent to Scry; or the ID of one that is there already. */
export async function sent(api: Api, name: string): Promise<string> {
  if (/^f_[a-z0-9]+$/.test(name)) return name; const path = fileAt(name); if (!path) throw new Trouble(EXIT.usage, `There is no file called ${name}.`);
  const r = await api.send('POST', `api/v2/files?name=${encodeURIComponent(basename(path))}`, readFileSync(path), { 'content-type': 'application/octet-stream' }); return answered<{ id: string }>(r, (await bytes(r)).toString('utf8'), !!api.token).id;
}
