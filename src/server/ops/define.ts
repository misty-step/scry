import type { z } from 'zod';
import { Fault, type Ctx } from '../env.ts';

/**
 * One operation. The same name and shape is a REST call, an MCP tool, a terminal command and what the app itself uses.
 * Add one in the ops.ts of its area (src/server/<area>/ops.ts) and list it there. Nothing else needs to know.
 */
export interface Op<I extends z.ZodType = z.ZodType, O = unknown> {
  name: string;
  /** One line. What it does, said to someone who has never seen Scry. */
  summary: string;
  /** For agents: when to use it, what comes back, what to do next. */
  detail?: string;
  writes: boolean;
  /** Takes something away that a person may miss. MCP clients ask before calling it. */
  destroys?: boolean;
  input: I;
  /** core: an MCP tool of its own. more: reachable by agents through REST, the terminal and MCP `run`. app: needs a signed-in person. */
  reach: 'core' | 'more' | 'app';
  /** Works when a plan has lapsed. */
  free?: boolean;
  run(ctx: Ctx, input: z.output<I>): Promise<O>;
}
export const op = <I extends z.ZodType, O>(o: Op<I, O>): Op<I, O> => o;

/** What was sent and no field took, by where it stood. It would be left out without a word, and whoever wrote it would believe it had arrived. */
export function lost(sent: unknown, taken: unknown, at = ''): { at: string; name: string; beside: string[] }[] {
  if (!sent || !taken || typeof sent !== 'object' || typeof taken !== 'object') return [];
  const to = (k: string) => (at ? `${at}.${k}` : k), has = taken as Record<string, unknown>;
  return Object.entries(sent).flatMap(([k, v]) => (v === undefined ? [] : k in has ? lost(v, has[k], to(k)) : Array.isArray(taken) ? [] : [{ at: to(k), name: k, beside: Object.keys(has) }]));
}

/** For an operation whose shape is settled and whose work is not written yet. */
export const soon = () => new Fault('busy', 'This is not built yet.');
