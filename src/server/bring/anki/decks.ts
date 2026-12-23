/**
 * Which decks become topics. A deck is a topic and its subdecks are its sections: a topic is where someone sets how well and by when,
 * and forty topics from one shared deck would be forty decisions. The exception is a shelf, a deck with nothing of its own that only holds
 * other decks which have subdecks themselves ("School" › "Anatomy" › "Heart"): there each deck on the shelf is a topic. Numbered decks
 * ("Lesson 1", "Lesson 2") are parts of one thing, never a shelf.
 */
export interface Shelf { path: string[]; title: string; decks: { id: number; section: string; order: number }[]; cards: number }
interface Node { name: string; path: string[]; id: number | null; cards: number; under: Map<string, Node> }
const PART = /\d|^(part|step|lesson|chapter|unit|week|module|book|level|stage|section|volume|day)\b|^[ivx]+$/i;
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const clean = (s: string) => s.replace(/[\0-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

export function shelve(decks: Map<number, string[]>, held: Map<number, number>, spare = 'From Anki'): Shelf[] {
  const root: Node = { name: '', path: [], id: null, cards: 0, under: new Map() };
  for (const [id, cards] of held) {
    let at = root; for (const part of (decks.get(id) ?? [spare]).map((p) => clean(p) || 'Untitled')) { let next = at.under.get(part); if (!next) at.under.set(part, (next = { name: part, path: [...at.path, part], id: null, cards: 0, under: new Map() })); at = next; }
    if (at.id === null) { at.id = id; at.cards = cards; } else { at.under.set('#' + id, { name: at.name, path: at.path, id, cards, under: new Map() }); }
  }
  const all = (n: Node): number => n.cards + [...n.under.values()].reduce((s, c) => s + all(c), 0), sorted = (n: Node) => [...n.under.values()].sort((a, b) => natural.compare(a.name, b.name));
  const topics: Node[] = [], walk = (n: Node, top: boolean) => {
    const kids = [...n.under.values()], numbered = kids.filter((k) => PART.test(k.name)).length * 2 > kids.length;
    if (top || (!n.cards && all(n) > 200 && !numbered && kids.some((k) => k.under.size))) sorted(n).forEach((k) => walk(k, false)); else topics.push(n);
  };
  walk(root, true);
  const names = Map.groupBy(topics, (t) => t.name.toLowerCase());
  return topics.map((t) => {
    const list: Shelf['decks'] = [], gather = (n: Node, trail: string[]) => { if (n.id !== null) list.push({ id: n.id, section: trail.join(' · ').slice(0, 120), order: list.length }); sorted(n).forEach((k) => gather(k, k.name === n.name ? trail : [...trail, k.name])); };
    gather(t, []); const twin = names.get(t.name.toLowerCase())!.length > 1 && t.path.length > 1;
    return { path: t.path, title: t.path.length === 1 && t.name === 'Default' ? spare : twin ? `${t.path.at(-2)}: ${t.name}`.slice(0, 120) : t.name, decks: list, cards: all(t) };
  });
}
