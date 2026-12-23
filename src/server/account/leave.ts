import { Declined, Fault, type Ctx } from '../env.ts';
import { forget } from './stripe.ts';

const chunks = <T>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/**
 * Delete someone for good: what they pay for, their files, and every row. In that order, so nobody is billed for a library that is gone.
 * Tables are looked up, not listed: one added later is covered as long as it says whose its rows are.
 */
export async function leave(ctx: Ctx): Promise<void> {
  const { db, env, owner } = ctx, all = <T>(sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v).all<T>().then((r) => r.results);
  const customer = await db.prepare('SELECT customer_ref FROM subscriptions WHERE user_id=?').bind(owner).first<string>('customer_ref');
  if (customer?.startsWith('cus_')) await forget(env, customer).catch((e: unknown) => {
    if (e instanceof Declined && e.status === 404) return;               // Stripe has forgotten them already
    console.error('leaving', owner, e); throw new Fault('busy', 'Your plan could not be cancelled, so nothing was deleted.', 'Try again in a minute.', e);
  });

  const [pictures, files, drawings, spoken, brought, arriving] = await Promise.all([
    all<{ files: string }>(`SELECT files FROM picture WHERE owner=? AND files<>'' AND files NOT LIKE 'starter:%'`, owner), all<{ id: string }>('SELECT id FROM file WHERE owner=?', owner),
    all<{ id: string }>(`SELECT id FROM answer WHERE owner=? AND json_extract(reply,'$.how')='drawn'`, owner), all<{ file: string }>('SELECT file FROM speech WHERE owner=?', owner), all<{ id: string }>('SELECT id FROM brought WHERE owner=?', owner),
    all<{ id: string; upload: string }>('SELECT id, upload FROM arriving WHERE owner=?', owner),
  ]);
  const keys = [...pictures.flatMap((p) => ['.ink', '.glow', '.png'].map((x) => p.files + x)), ...files.flatMap((f) => [`files/${f.id}`, `covers/${f.id}`]), ...drawings.map((d) => `drawings/${d.id}`), ...spoken.map((s) => s.file), ...brought.map((b) => `import/${b.id}/collection`)];
  for (let cursor: string | undefined, more = true; more;) { const page = await env.FILES.list({ prefix: `private/${owner}/`, cursor }); keys.push(...page.objects.map((o) => o.key)); more = page.truncated; cursor = page.truncated ? page.cursor : undefined; }
  for (const some of chunks(keys, 1000)) await env.FILES.delete(some);
  for (const a of arriving) await env.FILES.resumeMultipartUpload(`files/${a.id}`, a.upload).abort().catch(() => {});       // half sent; the ones that ran out are gone already

  const subject = await db.prepare('SELECT subject FROM identities WHERE learner=?').bind(owner).first<string>('subject');
  const theirs = await all<{ t: string; col: string }>(`SELECT m.name t, c.name col FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type='table' AND c.name IN ('owner','user_id','learner','userId')`);
  await db.batch([
    db.prepare('PRAGMA defer_foreign_keys=ON'),
    ...theirs.map(({ t, col }) => db.prepare(`DELETE FROM "${t}" WHERE "${col}"=?`).bind(col === 'userId' ? subject : owner)),
    // Codes, links and passkey challenges still waiting: some are named after the address, some hold it.
    db.prepare(`DELETE FROM verification WHERE identifier IN (SELECT kind||'-otp-'||lower(?1) FROM (SELECT 'sign-in' kind UNION SELECT 'email-verification' UNION SELECT 'forget-password'))
      OR (json_valid(value) AND (lower(json_extract(value,'$.email'))=lower(?1) OR json_extract(value,'$.userData.id')=?2))`).bind(ctx.email, subject),
    db.prepare('DELETE FROM "user" WHERE id=?').bind(subject), db.prepare('DELETE FROM users WHERE id=?').bind(owner),
  ]);
}
