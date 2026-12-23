import { describe, expect, it } from 'vitest';
import { box, matrixOf, pen, read, type Part } from '../src/shared/lesson.ts';
import { lead, meet, pose, turnsOf, type Meeting } from '../src/web/lesson/glide.ts';
import { bounded } from '../src/web/lesson/bounded.ts';
import { pageOf } from '../src/web/lesson/frame.ts';
import { sourceOf } from '../src/web/lesson/source.ts';

const part = (inside: string) => read(`<svg viewBox="0 0 400 400">${inside}</svg>`).parts[0]!;
/** What is drawn part of the way through a move, as a part, so that it can be measured. */
function midway(a: Part, m: Meeting, u: number): Part {
  const n = m.from.map((v, i) => v + (m.to[i]! - v) * u), i = lead(m.how), at = { how: m.how, ops: m.ops, n }, nums = n.slice(i + 2);
  return { ...a, ops: m.ops, turns: turnsOf(at), nums: nums.map((v, k) => v + centre(m.ops, k, n[i]!, n[i + 1]!)) };
}
/** Which numbers are places, and so are kept from the middle, is found by drawing the outline moved by one. */
function centre(ops: string, k: number, x: number, y: number): number { let i = 0; for (const op of ops) { const takes = { M: 2, L: 2, Q: 4, C: 6, Z: 0, T: 2 }[op] ?? 5; if (k < i + takes) { const at = k - i; return takes === 5 ? (at === 3 ? x : at === 4 ? y : 0) : at % 2 ? y : x; } i += takes; } return 0; }
const near = (p: Part, q: Part, by = 1.6) => { const a = box(p), b = box(q); for (const k of ['l', 't', 'r', 'b'] as const) expect(Math.abs(a[k] - b[k]), k).toBeLessThan(by); };

describe('one drawing becoming the next', () => {
  const pairs: [string, string, string][] = [
    ['a circle that moves and grows', '<circle id="a" class="ink" cx="100" cy="100" r="20"/>', '<circle id="a" class="ink" cx="300" cy="200" r="60"/>'],
    ['a line that bends', '<path id="a" class="ink" d="M50 50L350 50"/>', '<path id="a" class="ink" d="M50 50Q200 300 350 50"/>'],
    ['something that begins to turn', '<rect id="a" class="ink" x="180" y="80" width="40" height="120"/>', '<rect id="a" class="ink" x="180" y="80" width="40" height="120" transform="rotate(70 200 200)"/>'],
    ['a circle that becomes a drop', '<circle id="a" class="ink" cx="200" cy="200" r="50"/>', '<path id="a" class="ink" d="M200 120C240 180 260 210 240 240C220 265 180 265 160 240C140 210 160 180 200 120Z"/>'],
    ['an outline with more corners', '<path id="a" class="ink" d="M100 100L300 100L300 300Z"/>', '<path id="a" class="ink" d="M100 100L200 60L300 100L330 200L300 300L150 280Z"/>'],
    ['words that move', '<text id="a" class="label" x="100" y="80">air</text>', '<text id="a" class="label" x="260" y="300">air</text>'],
  ];
  it.each(pairs)('%s begins where it was, ends where it goes, and never breaks', (_, a, b) => {
    const p = part(a), q = part(b), m = meet(pose(p), pose(q))!; expect(m).toBeTruthy(); expect(m.from.length).toBe(m.to.length);
    for (const u of [0, 0.25, 0.5, 0.75, 1]) { const at = midway(p, m, u); expect(pen(at.ops, at.nums)).not.toMatch(/NaN|Infinity/); expect(matrixOf(at.turns).every(Number.isFinite)).toBe(true); }
    if (p.ops !== 'T') { near(midway(p, m, 0), p); near(midway(p, m, 1), q); } else expect([m.from.slice(-4), m.to.slice(-4)].map((n) => [n[0]! + n[2]!, n[1]! + n[3]!])).toEqual([[p.nums[0], p.nums[1]], [q.nums[0], q.nums[1]]]);
  });
  it('fades across when one cannot become the other', () => {
    const line = pose(part('<path class="ink" d="M50 50L350 50"/>')), ring = pose(part('<circle class="ink" cx="100" cy="100" r="20"/>')), word = pose(part('<text class="label" x="9" y="9">air</text>'));
    expect(meet(line, ring)).toBeNull(); expect(meet(word, ring)).toBeNull();
  });
  it('swings about the right point: a turn that begins from nothing keeps its pivot', () => {
    const arm = part('<path id="a" class="ink" d="M200 100L200 300"/>'), turned = part('<path id="a" class="ink" d="M200 100L200 300" transform="rotate(60 200 100)"/>'), half = midway(arm, meet(pose(arm), pose(turned))!, 0.5), b = box(half);
    expect(b.t).toBeCloseTo(100, 0); expect(b.b).toBeCloseTo(100 + 200 * Math.cos(Math.PI / 6), 0);
  });
});

describe('something to play with', () => {
  const page = pageOf('<script>scry.scene(() => {})</script>', { dark: true, paint: { '--ink': '#f3f3f0', '--spot': '#ff6443' } }, '');
  it('may reach nothing, and is told so before anything else is read', () => {
    const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)!; expect(policy[1]).toContain("default-src 'none'"); expect(policy[1]).not.toMatch(/https?:|\*|'self'|connect-src|unsafe-eval/);
    expect(page.indexOf('<head>') + 6).toBe(policy.index); expect(page.indexOf('<script')).toBeGreaterThan(policy.index); expect(page.indexOf('<style')).toBeGreaterThan(policy.index);
  });
  it('has the word of the page on every script, and on nothing else', () => {
    const marked = pageOf('<script>const s = "<script>"; scry.say(s)</script><SCRIPT type="text/javascript">1</SCRIPT>', { dark: false, paint: {} }, '', 'w-1'); expect(marked.match(/<script nonce="w-1"/g)).toHaveLength(3); expect(marked).toContain('const s = "<script>"'); expect(page).not.toContain('nonce');
  });
  it('wears the colours of the page it stands on', () => { expect(page).toContain('color-scheme:dark'); expect(page).toContain('--spot:#ff6443'); });
});

describe('loops that can be stopped', () => {
  const run = (code: string, most = Infinity) => { let n = 0; return new Function('__on', `${code}`)(() => { if (++n > most) throw new Error('A loop never ended.'); return true; }) as unknown; };
  it('leaves what the code does as it was', () => {
    for (const code of [
      'let n = 0; for (let i = 0; i < 9; i++) { if (i % 2) continue; n += i } return n',
      'let n = 0, i = 0; while (i < 5) i++, n += i; do { n++ } while (n < 40 && i); return n',
      'let s = ""; for (const x of [1, 2, 3]) for (const k in { a: 1, b: 2 }) s += k + x; return s',
      'const f = []; for (let i = 0; i < 3; i++) f.push(() => i); return f.map((g) => g()).join()',
      'let i = 0; for (;;) { if (++i > 6) break } return i',
      'let n = 9; while (n > 3 // until it is small\n) n -= 2; return n',
      'const s = "while (true) {", t = `for (;;) ${"x".repeat(2)} }`, r = /for (;;)["\'`]/; /* while (1) */ return [s, t, String(r)].join()',
      'const a = 12, b = 3, c = 2; let i = 0; while (a / b / c > i) i++; return "abc".replace(/[/"]/g, "") + i',
      'let n = 0; for (let i = 0, f = (a) => { while (a > 3) a--; return a }; f(i) < 3; i++) n += i; return n',
      'const o = { for: (x) => x, while: 2 }; return o.for(7) + o.while',
    ]) expect(run(bounded(code)), code).toEqual(run(code));
  });
  it('asks before every round, whether or not a loop has a body', () => {
    for (const code of ['while (true) {}', 'for (;;);', 'let a = 5; while (a > 1) a -= 0', 'do { } while (1)', 'let x = 1; for (let i = 0; i < 5; i += x * 0) x++', 'const f = () => { for (let i = 0; i >= 0; i++) ; }; f()', 'for (const a of [1]) while (a) ;']) expect(() => run(bounded(code), 1000), code).toThrow('A loop never ended.');
  });
});

describe('the part of a video', () => {
  it('is played from an address that sets no cookies, from where the part begins to where it ends', () => {
    for (const url of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x', 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ']) {
      const it = sourceOf(url, 75.4, 141.2)!, frame = new URL(it.frame!); expect(frame.host).toBe('www.youtube-nocookie.com'); expect(frame.pathname).toBe('/embed/dQw4w9WgXcQ');
      expect([frame.searchParams.get('start'), frame.searchParams.get('end')]).toEqual(['75', '142']); expect(it.link).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=75s');
    }
  });
  it('is a file when it is one, and their own needs no way to anywhere else', () => {
    expect(sourceOf('media/file/f_5m2k8x1q0z', 12, 40)).toEqual({ name: '', file: 'media/file/f_5m2k8x1q0z#t=12,40' });
    expect(sourceOf('https://example.test/talk.mp4?x=1', 3, 0)).toEqual({ name: 'example.test', file: 'https://example.test/talk.mp4?x=1#t=3', link: 'https://example.test/talk.mp4?x=1' });
  });
  it('is only linked to when we do not know the place, and is nothing when it is not an address', () => {
    expect(sourceOf('https://example.test/lecture', 0, 9)).toEqual({ name: 'example.test', link: 'https://example.test/lecture' });
    for (const url of ['javascript:alert(1)', 'http://example.test/a.mp4', 'data:text/html,x', 'media/file/../../api/v2/me', '//example.test/a.mp4', 'https://me@youtube.com/watch?v=dQw4w9WgXcQ', '']) expect(sourceOf(url, 0, 9), url).toBeNull();
  });
});
