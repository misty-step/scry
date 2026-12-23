import { expect, test } from 'vitest';
import { partOf, topicsOf } from '../src/web/library/twin';

const long = (topics: number, ideas: number, head = '') => head + Array.from({ length: topics }, (_, t) => [`# Topic ${t}`, 'keep: normally', '', ...Array.from({ length: ideas }, (_, i) => `- [ ] Idea ${t}.${i}`)].join('\n')).join('\n\n');
const whole = (p: { before: string; body: string; after: string }) => p.before + p.body + p.after;

test('a document of the usual length is shown as it is', () => { const text = long(4, 20), p = partOf(text, topicsOf(text), 60); expect(p).toEqual({ from: 0, before: '', body: text, after: '', topic: -1 }); });
test('a very long one is shown a topic at a time, and nothing of it is ever lost', () => {
  for (const text of [long(40, 100), long(40, 100, 'Mine.\n\n'), `${long(40, 100)}\n\n\n`, `\n\n${long(40, 100)}\n`]) {
    const names = topicsOf(text); expect(names).toHaveLength(40);
    for (const line of [0, names[1]!.line, names[7]!.line + 50, names[8]!.line - 1, names[39]!.line, 1e9, Infinity]) { const p = partOf(text, names, line); expect(whole(p)).toBe(text); expect(p.body.trimEnd()).toBe(p.body); expect(topicsOf(p.body)).toHaveLength(1); }
    const p = partOf(text, names, names[7]!.line + 50); expect([p.topic, p.body.split('\n')[0], p.from]).toEqual([7, '# Topic 7', names[7]!.line]);
    // Whatever is written there belongs to that topic, even when all of it goes.
    expect(topicsOf(p.before + p.after)).toHaveLength(39);
  }
});
test('one topic alone is not cut', () => { const text = long(1, 5000); expect(partOf(text, topicsOf(text), 900).topic).toBe(-1); });
