/** Where it comes from. Ideas written from memory are held against pages found on the web: a real quote is attached to what they support, and what they contradict is put right. */
import { z } from 'zod';
import { Changes, insert } from '../db/changes.ts';
import type { TopicRow } from '../db/rows.ts';
import { newId, type Ctx } from '../env.ts';
import { decide, search, write, type Hit } from '../models/openrouter.ts';
import { start, type Kind, type Work } from './jobs.ts';
import { open } from './read/open.ts';
import { homeOf, readPage, refused, type Page } from './read/page.ts';
import { Text } from './read/text.ts';
import { briefOf } from './write.ts';

interface Bare { id: string; title: string; claim: string }
interface Opened { url: string; page: Page; text: Text; id: string }

const FIND = `You check claims against pages from the web. For each claim, look for the one passage that settles it. Return a line for each claim that some page settles, and none for the others.
- claim: its number.
- page: the number of the page the passage is on.
- quote: one or two sentences copied from that page exactly, letter for letter, that by themselves show this very claim to be true, or false. At most 45 words. Never joined, shortened or tidied. A passage that only mentions the same subject settles nothing.
- verdict: "supports" when the quote says what the claim says. "contradicts" only when both cannot be true: another number, another cause, another name. A page that says less, or puts it differently, does not contradict it.
Prefer reference works, universities, museums, public bodies and original sources to shops and blogs.`;
const Found = z.object({ found: z.array(z.object({ claim: z.number().int(), page: z.number().int(), quote: z.string(), verdict: z.enum(['supports', 'contradicts']) })) });

const SHOWS = { yes: 'Someone who read only the quote would know that the claim, or the main thing it says, is true', no: 'The quote is about something else, is only background, or merely mentions the same subject' };
/** A second look, for next to nothing: does the quote by itself show what it is put beside? A wrong source is worse than none. */
async function shown(ctx: Ctx, pairs: { claim: string; quote: string }[]): Promise<boolean[]> {
  if (!pairs.length) return [];
  const said = await decide(ctx, 'sort', Object.fromEntries(pairs.map((p, n) => ['pair_' + n, p])), Object.fromEntries(pairs.map((_, n) => ['pair_' + n, { instructions: `Look only at pair_${n}. Does its quote, taken alone, show its claim?`, criteria: SHOWS }])));
  return pairs.map((_, n) => said['pair_' + n]?.choice !== 'no');
}

/** Where a source says something: the words copied from it, or else the sentence most like it, if that one shows the claim. Sharing its words is not enough: “does not cause” shares them all. Null when it says it nowhere, undefined when nobody could tell just now. */
export async function saidIn(ctx: Ctx, from: Text, { quote, claim }: { quote: string; claim: string }): Promise<{ quote: string; at: number } | null | undefined> {
  const exact = from.find(quote), near = exact ? null : from.nearest(quote || claim); if (!near) return exact;
  return shown(ctx, [{ claim, quote: near.quote }]).then(([yes]) => (yes ? near : null), () => undefined);
}

/** Places that sell, gather or guess rather than know. */
const WEAK = /(?:^|\.)(?:quora|reddit|pinterest|facebook|tiktok|instagram|twitter|x|answers|brainly|chegg|coursehero|quizlet|scribd|slideshare|amazon|ebay|etsy|medium|youtube|ask|fandom)\.com$/i;
async function openPages(ctx: Ctx, hits: Hit[], most: number): Promise<Opened[]> {
  const good = hits.filter((h) => { try { return !WEAK.test(new URL(h.url).hostname); } catch { return false; } }).slice(0, most + 2);
  const all = await Promise.all(good.map(async (h): Promise<Opened | null> => { try { const o = await open(ctx.env, h.url, 5_000_000, 8000); if (!/html/.test(o.type)) return null; const page = readPage(new TextDecoder().decode(o.bytes)); return refused(page) || page.text.length < 300 ? null : { url: homeOf(page, o.url), page, text: new Text(page.text), id: newId('s') }; } catch { return null; } }));
  return all.filter((p) => p !== null).slice(0, most);
}
/** The part of a long page that has most to do with the claims, so that a small model reads little. */
function about(text: string, claims: Bare[], most: number): string {
  if (text.length <= most) return text;
  const want = new Set(claims.flatMap((c) => `${c.title} ${c.claim}`.toLowerCase().match(/\p{L}{5,}/gu) ?? [])), blocks = text.split(/\n\n+/).map((b, n) => ({ b, n, score: (b.toLowerCase().match(/\p{L}{5,}/gu) ?? []).filter((w) => want.has(w)).length / Math.sqrt(b.length + 80) })); let size = 0;
  return blocks.sort((a, b) => b.score - a.score).filter((x) => (size += x.b.length + 2) <= most || x.n === 0).sort((a, b) => a.n - b.n).map((x) => x.b).join('\n\n');
}

const RIGHT = `A study app wrote a claim from memory. A page on the web seems to contradict it. Decide who is right, and be slow to change anything: pages are wrong too, and often the two only put it differently.
- change: true only when the claim states something false and the passage shows what is true.
- claim: the corrected claim, one plain sentence in the language and spelling of the old one. "" when change is false.
- say: a few words for the person, saying what was put right: "The Eiffel Tower is 330 m, not 324 m." "" when change is false.`;
const Right = z.object({ change: z.boolean(), claim: z.string(), say: z.string() });
/** The claim was wrong. Change it, have its lesson and questions written again, and leave a note that can be undone. */
async function correct(ctx: Ctx, idea: Bare, p: Opened, at: number): Promise<string | null> {
  const r = await write(ctx, 'check', RIGHT, JSON.stringify({ claim: idea.claim, page: p.page.title, address: p.url, passage: p.text.around(at) }), Right, { name: 'right' }); if (!r.change || !r.claim.trim()) return null;
  const b = await briefOf(ctx, idea.id); if (!b) return null;
  const asked = await ctx.db.prepare(`SELECT id FROM question WHERE idea=? AND deleted_at=0 AND state='ready'`).bind(idea.id).all<{ id: string }>(), c = new Changes(ctx, 'correct').update('idea', idea.id, { claim: r.claim.trim(), text: '', why: '', updated_at: Date.now() });
  for (const q of asked.results) c.update('question', q.id, { state: 'retired' });
  await c.commit(`Corrected “${idea.title}”: ${r.say.trim() || r.claim.trim()}`, idea.id); await start(ctx, 'write', b.topic.id, { ideas: [idea.id], from: p.text.around(at) }, 1, `Writing ${idea.title}`); return r.claim;
}

/** How many claims are looked up at once, and how many of a very large topic. */
const TOGETHER = 12, MOST = 48;
export const cite: Kind = {
  async run(ctx, { job, say }: Work) {
    const topic = await ctx.db.prepare('SELECT * FROM topic WHERE id=? AND owner=? AND deleted_at=0').bind(job.topic, ctx.owner).first<TopicRow>(); if (!topic) return;
    await say('Looking for sources');
    const bare = async () => (await ctx.db.prepare(`SELECT i.id, i.title, i.claim FROM idea i WHERE i.topic=? AND i.deleted_at=0 AND i.kind<>'line' AND NOT EXISTS(SELECT 1 FROM cite c WHERE c.idea=i.id) ORDER BY i.position LIMIT ${MOST}`).bind(topic.id).all<Bare>()).results, sources = new Map((await ctx.db.prepare(`SELECT id, url FROM source WHERE topic=? AND deleted_at=0 AND url<>''`).bind(topic.id).all<{ id: string; url: string }>()).results.map((s) => [s.url, s.id]));
    const all = await bare();
    for (let at = 0; at < all.length; at += TOGETHER) {
      let left = all.slice(at, at + TOGETHER);
      // First pages about the whole; then, for what they leave open, pages about just that.
      for (const round of [0, 1]) {
        if (!left.length || (round && left.length < 2 && all.length > 3)) break;
        const wanted = round ? `Trustworthy pages that state these facts: ${left.slice(0, 4).map((i) => i.claim).join(' ')}` : `Trustworthy reference pages about ${topic.title}: ${topic.about} ${left.slice(0, 5).map((i) => i.title).join(', ')}`, pages = await openPages(ctx, await search(ctx, wanted, 8), 4); if (!pages.length) continue;
        const { found } = await write(ctx, 'skim', FIND, `${pages.map((p, n) => `<page number="${n + 1}" title="${p.page.title.replace(/"/g, "'")}" address="${p.url}">\n${about(p.page.text, left, 14_000)}\n</page>`).join('\n\n')}\n\nClaims:\n${left.map((i, n) => `${n + 1}. ${i.claim}`).join('\n')}`, Found, { name: 'find' });
        const real = found.flatMap((f) => { const idea = left[f.claim - 1], page = pages[f.page - 1], q = page?.text.find(f.quote); return idea && page && q ? [{ idea, page, q, verdict: f.verdict }] : []; }), sure = await shown(ctx, real.map((r) => ({ claim: r.idea.claim, quote: r.q.quote }))), settled = new Set<string>();
        for (const [n, { idea, page, q, verdict }] of real.entries()) {
          if (settled.has(idea.id) || (verdict === 'supports' ? !sure[n] : !(await correct(ctx, idea, page, q.at)))) continue;
          const id = sources.get(page.url) ?? page.id; if (!sources.has(page.url)) { sources.set(page.url, id); await insert(ctx.db, 'source', { id, owner: ctx.owner, topic: topic.id, kind: 'web', title: page.page.title, author: page.page.author, url: page.url, text: page.page.text.slice(0, 200_000), origin: `found:${topic.id}:${page.url}`.slice(0, 500), added_at: Date.now() }, 'OR IGNORE').run(); }
          await insert(ctx.db, 'cite', { idea: idea.id, source: id, quote: q.quote, place: page.text.where(q.at) }, 'OR IGNORE').run(); settled.add(idea.id);
        }
        left = left.filter((i) => !settled.has(i.id));
      }
    }
  },
  async gaveUp() { /* it stays unsourced, which its page shows */ },
};
