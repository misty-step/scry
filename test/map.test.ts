import { describe, expect, test } from 'vitest';
import { comb, crowded, inside, settle, type Plot, type Seat } from '../src/shared/map.ts';

const ideas = (n: number, section = (_: number) => '') => Array.from({ length: n }, (_, k) => ({ id: `i${k}`, section: section(k) }));
const closest = (points: [number, number][]) => { let d = Infinity; points.forEach((a, i) => points.slice(i + 1).forEach((b) => { d = Math.min(d, Math.hypot(a[0] - b[0], a[1] - b[1])); })); return d; };
/** The nearest any picture comes to a picture of another topic, or to its name. */
const clearance = (plots: Map<string, Plot>, seats: Seat[]) => { let d = Infinity; seats.forEach((a, i) => seats.slice(i + 1).forEach((b) => { for (const p of plots.get(a.id)!.foot) for (const q of plots.get(b.id)!.foot) d = Math.min(d, Math.hypot(a.x + p[0] - b.x - q[0], a.y + p[1] - b.y - q[1])); })); return d; };

describe('the map', () => {
  test('pictures never touch, in any kind of topic', () => {
    for (const n of [1, 2, 7, 26, 200]) expect(closest(comb(n))).toBeGreaterThan(1.2);
    for (const kind of ['subject', 'text', 'set', 'book']) { const p = inside(kind, ideas(40, (k) => (kind === 'book' ? `Chapter ${k % 6}` : ''))); expect(p.at.size).toBe(40); expect(closest([...p.at.values()])).toBeGreaterThan(1.2); for (const [x, y] of p.at.values()) { expect(Math.abs(x)).toBeLessThan(p.w); expect(Math.abs(y)).toBeLessThan(p.h); } }
    expect(inside('subject', []).at.size).toBe(0);
  });
  test('a new topic sits beside what it resembles, and nothing else moves', () => {
    const plots = new Map(['weather', 'poems', 'latin', 'cooking', 'storms'].map((id, k) => [id, inside('subject', ideas(6 + k), id)])), first = settle(plots, [], ['weather', 'poems', 'latin', 'cooking'].map((id) => ({ id })));
    const after = settle(plots, first, [{ id: 'storms', near: [{ id: 'latin', weight: 1 }] }]), at = (id: string) => after.find((s) => s.id === id)!, far = (a: string, b: string) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y);
    expect(after.slice(0, 4)).toEqual(first); expect(far('storms', 'latin')).toBeLessThan(plots.get('storms')!.r + plots.get('latin')!.r + 3); expect(clearance(plots, after)).toBeGreaterThan(2);
  });
  test('a topic that has grown too large for its place is the one that moves, and only a little', () => {
    const plots = new Map(['a', 'b', 'c'].map((id) => [id, inside('subject', ideas(7), id)])), seats = settle(plots, [], ['a', 'b', 'c'].map((id) => ({ id }))); expect(crowded(plots, seats)).toEqual([]);
    plots.set('c', inside('subject', ideas(19), 'c')); expect(crowded(plots, seats)).toEqual(['c']);
    const was = seats[2]!, after = settle(plots, seats.slice(0, 2), [{ id: 'c', was: [was.x, was.y] }]); expect(after.slice(0, 2)).toEqual(seats.slice(0, 2)); expect(clearance(plots, after)).toBeGreaterThan(2); expect(Math.hypot(after[2]!.x - was.x, after[2]!.y - was.y)).toBeLessThan(6);
  });
  test('a hundred topics fit together closely, and quickly', () => {
    const plots = new Map(Array.from({ length: 100 }, (_, k) => [`t${k}`, inside(['subject', 'set', 'text', 'book'][k % 4]!, ideas(4 + (k * 7) % 30, (i) => (k % 4 === 3 ? `Chapter ${i % 5}` : '')), 'How something works')] as const)), t = performance.now();
    const seats = settle(plots, [], [...plots.keys()].map((id, k) => ({ id, near: k > 3 ? [{ id: `t${(k * 13) % k}`, weight: 1 }] : [] }))); expect(performance.now() - t).toBeLessThan(1500);
    expect(clearance(plots, seats)).toBeGreaterThan(2);
    // Taller than wide, for a phone held upright.
    const reach = (k: 'x' | 'y', half: 'w' | 'h') => Math.max(...seats.map((s) => s[k] + plots.get(s.id as `t${number}`)![half])) - Math.min(...seats.map((s) => s[k] - plots.get(s.id as `t${number}`)![half])), shape = reach('x', 'w') / reach('y', 'h'); expect(shape).toBeGreaterThan(0.5); expect(shape).toBeLessThan(0.9);
  });
});
