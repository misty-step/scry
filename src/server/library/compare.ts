/**
 * What it takes to make a document true. Three documents go in: the one someone hands over, how things stand now, and the one they
 * pulled. What they did not touch stays as it is now, even if it changed meanwhile. What they changed is done, unless someone else
 * changed the same thing since: then theirs stands and the plan says so. Pure: no database, and nothing happens here.
 */
import type { Change, IdeaKind, TopicKind, TopicState } from '../../shared/types.ts';
import { newId } from '../env.ts';
import { longDate, noon, type Doc, type DocIdea, type DocTopic, type Problem } from './document.ts';
import { same } from './write.ts';

export interface TopicNow { id: string; kind: TopicKind; state: TopicState; position: number; wish: string; archived: boolean; title: string }
export interface IdeaNow { id: string; topic: string; kind: IdeaKind; position: number; archived: boolean; title: string; /** About to be asked by whoever reads this, so it is not said what stood there. */ closed?: boolean }
/** Everything not deleted, put away or not, and the text it would print as. */
export interface Now { topics: TopicNow[]; ideas: IdeaNow[]; doc: Doc }
export interface Pulled { doc: Doc; /** One topic, or "" for everything. */ scope: string }

/** One change, as a sentence for a person and as fields for a program. */
export interface Line extends Change { say: string; /** Where in the document. 0 for something that is missing from it. */ line: number }
/** `stops`: nothing can be applied until this is fixed. The others only say what was left as it is. */
export interface Trouble extends Problem { stops: boolean }
export interface TopicSet { title?: string; about?: string; keep?: number; by?: number; state?: TopicState; position?: number; /** true: put away. false: bring back. */ away?: boolean }
export interface IdeaSet { title?: string; claim?: string; section?: string; position?: number; topic?: string; away?: boolean }
export interface Fresh { title: string; claim: string; section: string; position: number; /** One line of a text to know by heart. */ line: boolean }
export interface Plan {
  changes: Line[]; problems: Trouble[];
  topics: Map<string, TopicSet>; ideas: Map<string, IdeaSet>;
  /** New topics, by the ID they will have, and new ideas, by the topic they go into. */
  made: Map<string, TopicSet>; written: Map<string, Fresh[]>;
  /** For Scry to write: into a topic, or as a new topic with these settings. */
  wishes: { topic: string | null; words: string; each: string[]; set: TopicSet }[];
}

const cut = (s: string, n = 90) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const q = (s: string) => `“${cut(s, 80) || 'untitled'}”`;
export const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
/** Enough of a wish to know it again. Someone may have pasted a whole chapter. */
const gist = (s: string) => same(s.slice(0, 2000));
/** given is what they want, now is how it is, was is what they were looking at. */
const settle = (given: string, now: string, was: string | undefined) => (given === now ? 'same' : was === undefined ? 'take' : given === was ? 'keep' : was === now ? 'take' : 'clash');

/** The most that can stay where it is. Whatever is not in it is what someone moved. */
export function stayed(order: number[]): Set<number> {
  const tails: number[] = [], back = new Array<number>(order.length).fill(-1);
  order.forEach((v, i) => { let lo = 0, hi = tails.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (order[tails[mid]!]! < v) lo = mid + 1; else hi = mid; } if (lo) back[i] = tails[lo - 1]!; tails[lo] = i; });
  const kept = new Set<number>(); for (let i = tails.at(-1) ?? -1; i >= 0; i = back[i]!) kept.add(i);
  return kept;
}

/** Positions for what moved or came, following the order of the document. Everything else keeps its own, unless there is no room left between two of them. */
export function arrange(held: { id: string; position: number }[], order: string[], loose: Set<string>): Map<string, number> {
  const at = new Map(held.map((h) => [h.id, h.position])), list = held.filter((h) => !loose.has(h.id)).sort((a, b) => a.position - b.position).map((h) => h.id), firm = new Set(list), out = new Map<string, number>();
  // Each loose one hangs behind the one before it in the document. Those in front hang before the first one the document names.
  const behind = new Map<string, string[]>(), head: string[] = [], first = order.find((id) => firm.has(id)); let prev: string | null = null, any = false;
  for (const id of order) { if (firm.has(id)) { prev = id; continue; } if (!loose.has(id)) continue; any = true; if (prev === null) head.push(id); else { const l = behind.get(prev); if (l) l.push(id); else behind.set(prev, [id]); } }
  if (!any) return out;
  const all: string[] = first === undefined ? [...list, ...head] : []; if (first !== undefined) for (const id of list) { if (id === first) all.push(...head); all.push(id); const l = behind.get(id); if (l) all.push(...l); }
  for (let i = 0; i < all.length; i++) {
    if (firm.has(all[i]!)) continue;
    let j = i; while (j < all.length && !firm.has(all[j]!)) j++;
    const low = i ? at.get(all[i - 1]!)! : undefined, high = j < all.length ? at.get(all[j]!)! : undefined, n = j - i, step = low !== undefined && high !== undefined ? (high - low) / (n + 1) : 1, from = low ?? (high !== undefined ? high - n - 1 : -1);
    if (step < 1e-6) return new Map(all.flatMap((id, k) => (at.get(id) === k ? [] : [[id, k] as const])));
    for (let k = 0; k < n; k++) out.set(all[i + k]!, from + step * (k + 1));
    i = j - 1;
  }
  return out;
}

const STATE: Record<string, TopicState> = { learning: 'learning', waiting: 'queued', paused: 'paused' };
const LIMITS = { name: 120, sentence: 500, section: 120, description: 300 } as const;
/** What a topic says when its lines say nothing. */
const USUAL = { title: '', about: '', keep: '90%', by: '', state: 'learning' } as const;
/** Everything a topic's part of the document says, whatever line it is on. */
const told = (t: DocTopic) => JSON.stringify([t.title, t.about || USUAL.about, t.keep || USUAL.keep, t.by || USUAL.by, t.state || USUAL.state, t.ideas.map((i) => [i.id, i.title, i.claim, i.section, i.wish])]);
const reworded = (i: DocIdea, was: DocIdea) => i.title !== was.title || (!!i.claim && i.claim !== was.claim);
const CALLED = { title: 'name', about: 'description', keep: 'strength', by: 'date', state: 'state' } as const;

export function compare(given: Doc, now: Now, pulled: Pulled | null, wished: (topic: string, words: string) => boolean, tz: string): Plan {
  return new Comparison(given, now, pulled, wished, tz).plan;
}

class Comparison {
  readonly plan: Plan;
  private topicNow; private ideaNow; private inTopic; private docTopic; private docIdea; private wasTopic; private wasIdea;
  /** Which thing each line is about: ID → line. Every ID in the document is taken before any name is looked at. */
  private taken = new Map<string, number>();
  private byName; private byWish;

  constructor(private given: Doc, private now: Now, private pulled: Pulled | null, private wished: (topic: string, words: string) => boolean, private tz: string) {
    this.plan = { changes: [], problems: given.problems.map((p) => ({ ...p, stops: true })), topics: new Map(), ideas: new Map(), made: new Map(), written: new Map(), wishes: [] };
    this.topicNow = new Map(now.topics.map((t) => [t.id, t])); this.ideaNow = new Map(now.ideas.map((i) => [i.id, i])); this.inTopic = Map.groupBy(now.ideas, (i) => i.topic);
    this.docTopic = new Map(now.doc.topics.map((t) => [t.id, t])); this.docIdea = new Map(now.doc.topics.flatMap((t) => t.ideas.map((i) => [i.id, i])));
    this.wasTopic = new Map(pulled?.doc.topics.map((t) => [t.id, t])); this.wasIdea = new Map(pulled?.doc.topics.flatMap((t) => t.ideas.map((i) => [i.id, { doc: i, topic: t.id }] as const)));
    this.byName = Map.groupBy(now.topics, (t) => same(this.docTopic.get(t.id)?.title ?? t.title)); this.byWish = Map.groupBy(now.topics.filter((t) => t.wish), (t) => gist(t.wish));
    const repeat = (it: { id: string; line: number }) => { if (!it.id) return false; const first = this.taken.get(it.id); if (first === undefined) { this.taken.set(it.id, it.line); return false; } this.trouble(it.line, `“^${it.id}” is on line ${first} already. Take it off this line to make a new one.`, true); return true; };
    given.topics = given.topics.filter((t) => !repeat(t)); for (const t of given.topics) t.ideas = t.ideas.filter((i) => !repeat(i));
    this.topics(); this.missing();
    this.plan.changes.sort((a, b) => (a.line || Infinity) - (b.line || Infinity)); this.plan.problems.sort((a, b) => a.line - b.line);
  }

  private say(line: number, c: Omit<Line, 'line'>) { this.plan.changes.push({ ...c, line }); }
  private trouble(line: number, say: string, stops = false) { this.plan.problems.push({ line, say, stops }); }
  private setTopic(id: string, set: TopicSet) { this.plan.topics.set(id, { ...this.plan.topics.get(id), ...set }); }
  private setIdea(id: string, set: IdeaSet) { this.plan.ideas.set(id, { ...this.plan.ideas.get(id), ...set }); }
  private fits(line: number, what: keyof typeof LIMITS, words: string) { if (words.length <= LIMITS[what]) return true; this.trouble(line, `This ${what} is ${words.length} characters long. Keep it under ${LIMITS[what]}.`, true); return false; }
  private date(day: string) { return longDate(noon(day, this.tz), this.tz); }
  private share(line: number, words: string) { const n = Number(words.replace('%', '')) / 100; if (n >= 0.5 && n <= 0.99) return Number(n.toFixed(3)); this.trouble(line, `Keep has to be between 50% and 99%, not ${words}.`, true); return null; }
  /** Without an ID, a name says which one is meant. One that was put away and is named again comes back. */
  private adopt(line: number, list: { id: string; archived: boolean }[] | undefined) { const free = (list ?? []).filter((x) => !this.taken.has(x.id)), it = free.find((x) => !x.archived) ?? free[0]; if (it) this.taken.set(it.id, line); return it?.id ?? ''; }

  // ── Topics ─────────────────────────────────────────────────────────────────

  private topics() {
    const { plan, pulled, topicNow } = this, order: string[] = [], fresh = new Map<string, { title: string; set: TopicSet }>();
    for (const t of this.given.topics) {
      const words = [t.title, t.about ?? '', t.ideas.map((i) => `- ${[i.title, i.claim].filter(Boolean).join(': ')}`).join('\n')].filter(Boolean).join('\n\n');
      const id = t.id || this.adopt(t.line, this.byName.get(same(t.title))) || this.adopt(t.line, this.byWish.get(gist(words))) || this.adopt(t.line, this.byWish.get(gist(t.title))), is = topicNow.get(id), was = this.wasTopic.get(id);
      if (id && !is && !was) { this.trouble(t.line, `There is no topic ${id}. Take “^${id}” off to add this as a new one.`, true); continue; }
      if (was && (!is || is.archived)) { if (told(t) !== told(was)) this.trouble(t.line, is ? `${q(t.title)} was put away since this was pulled. It was left alone.` : `${q(t.title)} was deleted since this was pulled. Take “^${id}” off to make it again.`); continue; }
      if (is) { order.push(id); this.settings(t, is, was); this.ideas(gist(is.wish) === gist(words) ? { ...t, ideas: t.ideas.filter((i) => !i.wish) } : t, id, is.title, is.kind === 'text'); continue; }      // its wishes were made with it

      if (!t.title || !this.fits(t.line, 'name', t.title) || !this.fits(t.line, 'description', t.about ?? '')) continue;
      const keep = t.keep ? this.share(t.line, t.keep) : 0; if (keep === null) continue;
      const set: TopicSet = { title: t.title, ...(t.about ? { about: t.about } : {}), ...(keep ? { keep } : {}), ...(t.by ? { by: noon(t.by, this.tz) } : {}), ...(t.state && t.state !== 'learning' && STATE[t.state] ? { state: STATE[t.state]! } : {}) }, made = newId('t');
      order.push(made); fresh.set(made, { title: t.title, set });
      // Only a name, or a name and wishes: Scry writes all of it, and in one go so that it hangs together.
      if (t.ideas.every((i) => !i.id && (i.wish || !i.claim))) { plan.wishes.push({ topic: null, words, each: [], set }); this.say(t.line, { do: 'make', what: t.title, say: `Have Scry write ${q(t.title)}${t.ideas.length ? `, with ${t.ideas.length === 1 ? q(t.ideas[0]!.title) : `your ${t.ideas.length} lines`} in it` : ''}` }); continue; }
      plan.made.set(made, set); const n = this.ideas(t, made, t.title, false); this.say(t.line, { do: 'make', what: t.title, say: `Add ${q(t.title)}${n ? ` with ${count(n, 'idea')}` : ''}` });
    }
    // Only a whole document says what order topics come in. Whatever is new goes where it was written all the same.
    const { loose, moved } = this.order(order, this.now.topics.filter((t) => !t.archived), pulled && !pulled.scope ? pulled.doc.topics.map((t) => t.id) : []);
    for (const [id, position] of arrange(this.now.topics.filter((t) => !t.archived), order, loose)) { const f = fresh.get(id); if (f) f.set.position = position; else this.setTopic(id, { position }); }
    for (const id of moved) { const before = order[order.indexOf(id) - 1], name = topicNow.get(id)!.title, after = before && (fresh.get(before)?.title ?? topicNow.get(before)!.title); this.say(this.taken.get(id)!, { do: 'move', what: name, id, to: after ? `after ${q(after)}` : 'first', say: `Move ${q(name)} ${after ? `after ${q(after)}` : 'to the top'}` }); }
  }

  /** What is loose has no place yet or has lost it. What was moved is what the person took out of the order they saw: first of all what they put elsewhere anyway. */
  private order(order: string[], held: { id: string; position: number }[], was: string[], elsewhere = new Set<string>()) {
    const here = new Map([...held].sort((a, b) => a.position - b.position).map((h, n) => [h.id, n])), rank = new Map(was.map((id, n) => [id, n])), known = order.filter((id) => here.has(id) && rank.has(id));
    const out = (ids: string[], place: Map<string, number>) => { const stay = stayed(ids.map((id) => place.get(id)!)); return ids.filter((_, n) => !stay.has(n)); }, others = known.filter((id) => !elsewhere.has(id));
    // Asked for again after it was done, or done by someone else meanwhile: there is nothing left to move.
    const moved = !out(known, here).length ? [] : elsewhere.size && !out(others, rank).length ? known.filter((id) => elsewhere.has(id)) : out(known, rank);
    return { moved, loose: new Set([...order.filter((id) => !here.has(id)), ...moved]) };
  }

  private settings(given: DocTopic, is: { id: string; title: string; archived: boolean }, was: DocTopic | undefined) {
    // Without an ID the name only says which topic is meant, however it is typed.
    const { id } = is, doc = this.docTopic.get(id)!, name = doc.title || is.title, t = given.id ? given : { ...given, title: '' };
    if (is.archived) { this.setTopic(id, { away: false }); this.say(t.line, { do: 'restore', what: name, id, say: `Bring ${q(name)} back` }); }
    for (const field of ['title', 'about', 'keep', 'by', 'state'] as const) {
      // In a whole document what is left out means the usual. In a piece of one it means nothing.
      const to = t[field] || (was ? USUAL[field] : t[field]), from = doc[field] ?? USUAL[field]; if (to === undefined || (field === 'title' && !to)) continue;
      const verdict = settle(to, from, was ? was[field] ?? USUAL[field] : undefined);
      if (verdict === 'clash') this.trouble(t.line, `The ${CALLED[field]} of ${q(name)} was changed since this was pulled. It is ${from ? `“${field === 'by' ? this.date(from) : cut(from)}”` : 'empty'} now, and was left so.`);
      if (verdict !== 'take') continue;
      const tell = (kind: Change['do'], say: string, a: string = from, b: string = to) => this.say(t.line, { do: kind, what: name, id, from: a, to: b, say });
      if (field === 'title' && this.fits(t.line, 'name', to)) { this.setTopic(id, { title: to }); tell('edit', `Rename ${q(from)} to ${q(to)}`); }
      if (field === 'about' && this.fits(t.line, 'description', to)) { this.setTopic(id, { about: to }); tell('edit', to ? `Describe ${q(name)} as “${cut(to)}”` : `Take the description off ${q(name)}`); }
      if (field === 'keep') { const keep = this.share(t.line, to); if (keep !== null) { this.setTopic(id, { keep }); tell('target', `Keep ${q(name)} at ${to} instead of ${from}`); } }
      if (field === 'by') { this.setTopic(id, { by: to ? noon(to, this.tz) : 0 }); tell('target', to ? `Know ${q(name)} by ${this.date(to)}${from ? ` instead of ${this.date(from)}` : ''}` : `Take the date off ${q(name)}`, from && this.date(from), to && this.date(to)); }
      if (field === 'state' && STATE[to]) { this.setTopic(id, { state: STATE[to]! }); tell('target', to === 'paused' ? `Pause ${q(name)}` : to === 'waiting' ? `Let ${q(name)} wait` : `Start ${q(name)} now`); }
    }
  }

  // ── Ideas ──────────────────────────────────────────────────────────────────

  /** The ideas under one topic. Returns how many of them are new and written out. */
  private ideas(t: DocTopic, topic: string, title: string, verse: boolean): number {
    const { plan, pulled } = this, known = this.inTopic.get(topic) ?? [], byName = Map.groupBy([...known, ...known.filter((i) => i.closed && i.kind === 'line')], (i, n) => same(n < known.length ? this.docIdea.get(i.id)?.title ?? i.title : i.title));
    const order: string[] = [], news = new Map<string, DocIdea>(), wants: DocIdea[] = [], sections = new Map<string, { ids: string[]; from: string; to: string; line: number }>();
    for (const given of t.ideas) {
      // A long line someone broke in two is still one line of the poem.
      const i = verse && given.claim ? { ...given, title: `${given.title} ${given.claim}`, claim: '' } : given, key = same(i.title), id = i.id || this.adopt(i.line, byName.get(key)) || this.elsewhere(i), is = this.ideaNow.get(id);
      if (id && !is) { const was = this.wasIdea.get(id); if (!was) this.trouble(i.line, `There is no idea ${id}. Take “^${id}” off to add this as a new one.`, true); else if (was.topic !== topic || reworded(i, was.doc)) this.trouble(i.line, `${q(i.title)} was deleted since this was pulled. Take “^${id}” off to add it again.`); continue; }
      if (is) { if (this.idea(i.id ? i : { ...i, title: this.docIdea.get(id)!.title }, is, topic, title, sections)) order.push(id); continue; }
      if (i.wish || !(i.claim || verse)) { if (!this.wished(topic, key)) wants.push(i); continue; }
      if (!this.fits(i.line, verse ? 'sentence' : 'name', i.title) || !this.fits(i.line, 'sentence', i.claim) || !this.fits(i.line, 'section', i.section)) continue;
      const slot = `+${i.line}`; news.set(slot, i); order.push(slot); if (!plan.made.has(topic)) this.say(i.line, { do: 'make', what: i.title, to: title, say: `Add ${q(i.title)} to ${q(title)}` });
    }
    const elsewhere = new Set([...sections.values()].flatMap((g) => (this.section(g, topic, known) ? [] : g.ids)));
    if (wants.length) {
      plan.wishes.push({ topic, words: wants.map((i) => (wants.length > 1 ? '- ' : '') + [i.title, i.claim].filter(Boolean).join(': ')).join('\n'), each: wants.map((i) => same(i.title)), set: {} });
      for (const i of wants) this.say(i.line, { do: 'make', what: i.title, to: title, say: `Have Scry write about ${q(i.title)} in ${q(title)}` });
    }
    const held = known.filter((i) => !i.archived), { loose, moved } = this.order(order, held, pulled ? this.wasTopic.get(topic)?.ideas.map((i) => i.id) ?? [] : [], elsewhere), name = (id: string) => news.get(id)?.title ?? this.called(id);
    for (const [id, position] of arrange(held, order, loose)) { const i = news.get(id); if (!i) this.setIdea(id, { position }); else { const f = { title: i.title, claim: i.claim || i.title, section: i.section, position, line: verse }, l = plan.written.get(topic); if (l) l.push(f); else plan.written.set(topic, [f]); } }
    const place = new Map(order.map((id, n) => [id, n]));
    for (const id of moved) if (!elsewhere.has(id)) { const before = order[place.get(id)! - 1]; this.say(this.taken.get(id)!, { do: 'move', what: name(id), id, to: before ? `after ${q(name(before))}` : 'first', say: `Move ${q(name(id))} ${before ? `after ${q(name(before))}` : `to the start of ${q(title)}`}` }); }
    return news.size;
  }

  /** Cut from one topic and typed into another, without its ID: still the same idea. */
  private strays: Map<string, string[]> | null = null;
  private elsewhere(i: DocIdea): string {
    if (!this.pulled || !i.claim) return '';
    if (!this.strays) { this.strays = new Map(); for (const [id, w] of this.wasIdea) if (!this.taken.has(id) && this.ideaNow.has(id)) { const k = `${same(w.doc.title)}\n${same(w.doc.claim)}`; this.strays.set(k, [...(this.strays.get(k) ?? []), id]); } }
    const id = this.strays.get(`${same(i.title)}\n${same(i.claim)}`)?.find((x) => !this.taken.has(x)) ?? ''; if (id) this.taken.set(id, i.line); return id;
  }

  /** What an idea is called when speaking of it. A line to know by heart is its own name, which is just what is not said when it is about to be asked. */
  private called(id: string) { const is = this.ideaNow.get(id)!; return (is.closed && is.kind === 'line' ? '' : this.docIdea.get(id)!.title) || is.title; }

  /** One idea that exists. Returns whether it has a place in this topic. */
  private idea(i: DocIdea, is: IdeaNow, topic: string, title: string, sections: Map<string, { ids: string[]; from: string; to: string; line: number }>): boolean {
    const { id } = is, doc = this.docIdea.get(id)!, was = this.wasIdea.get(id), verse = is.kind === 'line', name = this.called(id);
    if (is.archived) {
      if (was) { if (reworded(i, was.doc)) this.trouble(i.line, `${q(name)} was put away since this was pulled. It was left alone.`); return false; }
      this.setIdea(id, { away: false }); this.say(i.line, { do: 'restore', what: name, id, say: `Bring ${q(name)} back` });
    }
    const spot = settle(topic, is.topic, was?.topic), from = this.topicNow.get(is.topic)?.title ?? '';
    if (spot === 'clash') this.trouble(i.line, `${q(name)} was moved to ${q(from)} since this was pulled. It was left there.`);
    if (spot === 'take') { this.setIdea(id, { topic, section: i.section }); this.say(i.line, { do: 'move', what: name, id, from, to: title, say: `Move ${q(name)} to ${q(title)}` }); }

    // Someone who was not shown a sentence cannot mean to change it.
    const unseen = i.hidden || was?.doc.hidden || (verse && is.closed && i.title === is.title); if (unseen && (i.claim || (verse && was && i.title !== was.doc.title))) this.trouble(i.line, `What ${q(name)} says was left out, because it is about to be asked. It was not changed. Ask it first, or pull again with peek.`);
    const change = (what: 'name' | 'sentence', to: string, now: string, old: string | undefined, set: IdeaSet, say: string) => {
      const verdict = to ? settle(to, now, old) : 'same', shut = is.closed && (verse || what === 'sentence');   // nothing written under it is not a wish for nothing
      if (verdict === 'clash') this.trouble(i.line, `The ${verse ? 'line' : what} ${q(name)} was changed since this was pulled. It ${shut ? '' : `says “${cut(now)}” now, and `}was left so.`);
      if (verdict === 'take' && this.fits(i.line, verse ? 'sentence' : what, to)) { this.setIdea(id, set); this.say(i.line, { do: 'edit', what: name, id, ...(shut ? {} : { from: now }), to, say }); }
    };
    change('name', unseen && verse ? '' : i.title, doc.title, was?.doc.title, verse ? { claim: i.title } : { title: i.title }, `${verse ? 'Change the line' : 'Rename'} ${q(name)} to ${q(i.title)}`);
    change('sentence', unseen ? '' : i.claim, doc.claim, was?.doc.claim, { claim: i.claim }, `Change ${q(name)} to say “${cut(i.claim)}”`);
    if (spot === 'same' && (was || i.section) && settle(i.section, doc.section, was?.doc.section) === 'take' && this.fits(i.line, 'section', i.section)) {
      this.setIdea(id, { section: i.section }); const k = `${doc.section}\n${i.section}`, g = sections.get(k); if (g) g.ids.push(id); else sections.set(k, { ids: [id], from: doc.section, to: i.section, line: i.line });
    }
    return spot === 'same' || spot === 'take';
  }

  /** Renaming a section touches every idea in it, and is one thing to a person. Returns whether that is what happened. */
  private section(g: { ids: string[]; from: string; to: string; line: number }, topic: string, known: IdeaNow[]) {
    const ids = new Set(g.ids), whole = !!g.from && !!g.to && known.every((i) => i.archived || ids.has(i.id) || this.docIdea.get(i.id)?.section !== g.from), what = g.ids.length === 1 ? this.called(g.ids[0]!) : `${g.ids.length} ideas`, them = g.ids.length === 1 ? q(what) : what;
    this.say(g.line, whole ? { do: 'edit', what: g.from, id: topic, from: g.from, to: g.to, say: `Rename the section “${cut(g.from)}” to “${cut(g.to)}”` } : { do: 'move', what, ...(g.ids.length === 1 ? { id: g.ids[0] } : {}), from: g.from, to: g.to, say: g.to ? `Put ${them} under “${cut(g.to)}”` : `Take ${them} out of “${cut(g.from)}”` });
    return whole;
  }

  // ── What is missing from a whole document was taken out on purpose ─────────

  private missing() {
    if (!this.pulled) return;
    for (const id of this.wasTopic.keys()) { const is = this.topicNow.get(id); if (is && !is.archived && !this.taken.has(id)) { this.setTopic(id, { away: true }); this.say(0, { do: 'archive', what: is.title, id, say: `Put ${q(is.title)} away` }); } }
    for (const [id, was] of this.wasIdea) {
      const is = this.ideaNow.get(id), gone = (t: string) => this.topicNow.get(t)?.archived || this.plan.topics.get(t)?.away;
      if (!is || is.archived || this.taken.has(id) || gone(is.topic) || gone(was.topic)) continue;
      const name = this.called(id), from = this.topicNow.get(is.topic)?.title ?? ''; this.setIdea(id, { away: true }); this.say(0, { do: 'archive', what: name, id, from, say: `Put ${q(name)} away` });
    }
  }
}

/** "2 new, 1 changed, 1 put away" */
export function inShort(changes: Pick<Change, 'do'>[]): string {
  const n = (...kinds: Change['do'][]) => changes.filter((c) => kinds.includes(c.do)).length;
  return [[n('make'), 'new'], [n('edit', 'target'), 'changed'], [n('move'), 'moved'], [n('restore'), 'brought back'], [n('archive'), 'put away']].filter(([k]) => k).map(([k, w]) => `${k} ${w}`).join(', ');
}
