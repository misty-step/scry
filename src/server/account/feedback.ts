import { NOTES, type Note } from '../../shared/account.ts';
import { Fault, type Ctx, type Env } from '../env.ts';

const LARGEST = 524_288;                                                 // production's column takes half a megabyte

/** The picture inside a data: URL. */
function picture(url: string): ArrayBuffer {
  const text = /^data:image\/png;base64,(iVBORw0KGgo[A-Za-z0-9+/]+={0,2})$/.exec(url)?.[1] ?? ''; let bytes = new Uint8Array();
  try { bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0)); } catch { /* cut short */ }
  if (!bytes.length) throw new Fault('bad_input', 'The picture must be a PNG.', 'Send it as data:image/png;base64,…, or leave it out.');
  if (bytes.byteLength > LARGEST) throw new Fault('too_much', 'That picture is over 512 KB.', 'Send a smaller one.');
  return bytes.buffer;
}

export async function keepNote(ctx: Ctx, n: { say: string; screenshot?: string; at: string }): Promise<void> {
  const seconds = Math.floor(ctx.now / 1000), today = await ctx.db.prepare('SELECT COUNT(*) n FROM feedback WHERE user_id=? AND created_at>?').bind(ctx.owner, seconds - 86_400).first<number>('n');
  if ((today ?? 0) >= 50) throw new Fault('slow_down', 'That is a lot of feedback for one day.', 'Send the rest tomorrow.');
  await ctx.db.prepare('INSERT INTO feedback(user_id,note,path,card_ref,screenshot_png,created_at) VALUES(?,?,?,?,?,?)').bind(ctx.owner, n.say, n.at, /\b[qit]_[0-9a-z]+/.exec(n.at)?.[0] ?? '', n.screenshot ? picture(n.screenshot) : null, seconds).run();
}

/** Whoever runs this Scry: named in OPERATORS, or on someone's own machine the person who was there first. */
export async function runsIt(ctx: { env: Env & { OPERATORS?: string }; db: D1Database; owner: number; email: string }): Promise<boolean> {
  const named = (ctx.env.OPERATORS ?? '').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean);
  if (named.length) return named.includes(ctx.email.toLowerCase());
  return ctx.env.LOCAL === '1' && (await ctx.db.prepare('SELECT MIN(id) id FROM users').first<number>('id')) === ctx.owner;
}

export const notes = (ctx: Ctx, before: number): Promise<Note[]> => ctx.db.prepare(`SELECT f.id, u.email, f.note say, f.path at, f.created_at*1000 sentAt, f.screenshot_png IS NOT NULL picture FROM feedback f JOIN users u ON u.id=f.user_id WHERE f.id<? ORDER BY f.id DESC LIMIT ${NOTES}`)
  .bind(before).all<Omit<Note, 'picture'> & { picture: number }>().then((r) => r.results.map((n) => ({ ...n, picture: !!n.picture })));
export async function notePicture(db: D1Database, id: number): Promise<ArrayBuffer | null> { const row = await db.prepare('SELECT screenshot_png png FROM feedback WHERE id=?').bind(id).first<{ png: ArrayBuffer | number[] | null }>(); return row?.png ? new Uint8Array(row.png as ArrayBuffer).buffer as ArrayBuffer : null; }
