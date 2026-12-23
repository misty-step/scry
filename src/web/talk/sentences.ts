/**
 * Cuts a text into pieces to read aloud one after another, at the ends of sentences.
 * Each piece stands in the text exactly as given, so whoever shows the text can find and mark it.
 */
const SHORT = 28, LONG = 340;
/** A stop that ends an abbreviation or an initial, not a sentence. */
const goesOn = /(?:^|[\s(“"])(?:Dr|Mr|Mrs|Ms|St|Prof|Sr|Jr|vs|etc|e\.g|i\.e|ca?|approx|No|Fig|[A-Z])\.\s*$/;

export function sentences(text: string): string[] {
  const cuts = typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text), (s) => s.segment) : (text.match(/[^.!?\n]+(?:[.!?]+["”’)]*|\n|$)\s*/g) ?? [text]);
  const out: string[] = []; let held = '';
  for (const cut of cuts.flatMap(shorter)) {
    held += cut;
    // "Yes." alone sounds clipped, so it is read together with what follows it.
    if (held.trim().length < SHORT || goesOn.test(held)) continue;
    out.push(held); held = '';
  }
  if (held.trim()) { if (out.length && held.trim().length < SHORT && (out.at(-1)! + held).length < LONG) out[out.length - 1] += held; else out.push(held); }
  return out.map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** A very long sentence is cut where it takes a breath, so the first words are not kept waiting for the last. */
function shorter(s: string): string[] {
  if (s.length <= LONG) return [s];
  const breaths = [...s.matchAll(/[;:,—–]\s+|\s+/g)].map((m) => ({ at: m.index + m[0].length, worth: /^[;:—–]/.test(m[0]) ? 3 : m[0].startsWith(',') ? 2 : 0 })).filter((b) => b.at > 80 && b.at < s.length - 40);
  const best = breaths.filter((b) => b.at <= LONG).sort((a, b) => b.worth - a.worth || b.at - a.at)[0];
  return best ? [s.slice(0, best.at), ...shorter(s.slice(best.at))] : [s];
}

/** Sentences as they are finished, from a text that is still arriving. */
export function arriving() {
  let text = '', given = 0, over = false, wake = () => {};
  return {
    add(more: string) { text += more; wake(); },
    end() { over = true; wake(); },
    async *[Symbol.asyncIterator](): AsyncGenerator<string> {
      for (;;) {
        // Looked at afresh after each one: more may have come while it was being read. The last may not be whole yet.
        const all = sentences(text);
        if (given < all.length - (over ? 0 : 1)) yield all[given++]!;
        else if (over) return;
        else await new Promise<void>((r) => { wake = r; });
      }
    },
  };
}
