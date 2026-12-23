/** Every operation an agent can reach, described once for all of them: MCP, the command line, OpenAPI and llms.txt are written from this. */
import { z } from 'zod';
import type { Op } from '../ops/define.ts';
import { ops } from '../ops/index.ts';

export interface Schema { type?: string; description?: string; properties?: Record<string, Schema>; required?: string[]; [key: string]: unknown }
export interface Entry { name: string; /** "Write topic" */ title: string; summary: string; detail: string; writes: boolean; /** Takes something away that a person may miss. */ destroys: boolean; core: boolean; /** Works when a plan has lapsed. */ free: boolean; input: Schema }

const title = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replaceAll('_', ' ');
function schemaOf(o: Op): Schema {
  const { $schema: _, ...s } = z.toJSONSchema(o.input, { io: 'input', unrepresentable: 'any' }) as Schema;
  return { ...s, type: 'object', properties: s.properties ?? {} };
}
let made: Entry[] | null = null;
/** In the order areas list them, which never changes between two requests. */
export const catalog = (): Entry[] => (made ??= (Object.values(ops) as unknown as Op[]).filter((o) => o.reach !== 'app').map((o) => ({ name: o.name, title: title(o.name), summary: o.summary, detail: o.detail ?? '', writes: o.writes, destroys: !!o.destroys, core: o.reach === 'core', free: !!o.free, input: schemaOf(o) })));
export const entry = (name: string) => catalog().find((e) => e.name === name);

/** The one someone probably meant. */
export function nearest(name: string, among: string[]): string | null {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, ''), want = plain(name), close = among.find((n) => plain(n) === want) ?? among.find((n) => want.length > 2 && (plain(n).includes(want) || want.includes(plain(n))));
  return close ?? null;
}
/** Names that were sent and that nothing listens to. Left alone they would vanish without a word. */
export function strangers(e: Entry, input: unknown): string[] {
  const known = Object.keys(e.input.properties ?? {}); return input && typeof input === 'object' ? Object.keys(input).filter((k) => !known.includes(k)) : [];
}
/** "id (required), title, keep" */
export const takes = (e: Entry) => Object.keys(e.input.properties ?? {}).map((k) => (e.input.required?.includes(k) ? `${k} (required)` : k)).join(', ') || 'nothing';
