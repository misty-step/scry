import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apply, box, crowding, matrixOf, obstacles, outline, over, pen, read, runs, settle, textBox, write, type Part } from '../src/shared/lesson.ts';

const svg = (inside: string, head = 'viewBox="0 0 400 400"') => `<svg ${head}>${inside}</svg>`;
const one = (inside: string) => read(svg(inside)).parts[0]!;
const near = (b: { l: number; t: number; r: number; b: number }, want: number[]) => [b.l, b.t, b.r, b.b].forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 0));

describe('reading a drawing', () => {
  it('turns every shape into an outline it can measure', () => {
    near(box(one('<circle id="a" class="ink" cx="100" cy="80" r="30"/>')), [70, 50, 130, 110]);
    near(box(one('<ellipse class="ink" cx="100" cy="80" rx="30" ry="10"/>')), [70, 70, 130, 90]);
    near(box(one('<rect class="ink" x="10" y="20" width="50" height="40" rx="6"/>')), [10, 20, 60, 60]);
    near(box(one('<line class="ink" x1="10" y1="20" x2="50" y2="5"/>')), [10, 5, 50, 20]);
    near(box(one('<polygon class="solid" points="10,10 40,10 25,40"/>')), [10, 10, 40, 40]);
    near(box(one('<path class="ink" d="m10 10h30v20H10z"/>')), [10, 10, 40, 30]);
    near(box(one('<path class="ink" d="M100 100a50 50 0 01100 0"/>')), [100, 50, 200, 100]);
  });
  it('keeps a circle round at every size and place', () => {
    let worst = 0;
    for (let r = 2; r < 12; r += 0.07) for (let x = 40; x < 41; x += 0.13) for (const circle of [`<circle class="ink" cx="${x}" cy="50" r="${r}"/>`, `<path class="ink" d="M${x - r} 50A${r} ${r} 0 1 1 ${x + r} 50A${r} ${r} 0 1 1 ${x - r} 50Z"/>`]) {
      const p = one(circle), d = pen(p.ops, p.nums), [, x1, y1, rx, , , , , x2, y2] = /^M([\d.]+) ([\d.]+)A([\d.]+) ([\d.]+) (\S+) (\d) (\d) ([\d.]+) ([\d.]+)/.exec(d)!.map(Number) as number[], half = Math.hypot(x2! - x1!, y2! - y1!) / 2;
      // A radius larger than half the way across draws a flat half, or one that is too tall. A smaller one is enlarged until it fits.
      worst = Math.max(worst, rx! > half ? Math.sqrt(rx! ** 2 - half ** 2) / r : 0);
    }
    expect(worst).toBeLessThan(1e-3);
  });
  it('makes smooth and relative curves plain', () => {
    expect(pen('MCC', one('<path d="M0 0C10 0 20 10 20 20S30 40 40 40"/>').nums)).toBe('M0 0C10 0 20 10 20 20C20 30 30 40 40 40');
    expect(one('<path d="M10 10q10 0 10 10t10 10"/>')).toMatchObject({ ops: 'MQQ', nums: [10, 10, 20, 10, 20, 20, 20, 30, 30, 30] });
    expect(one('<path d="M10 10 20 20 30 10"/>').ops).toBe('MLL');
  });
  it('knows a part by its id, by its place in a named group, or by its looks', () => {
    const { parts } = read(svg('<g id="tree"><circle r="9"/><path d="M0 0L9 9"/></g><circle id="sun" r="20"/><line x1="0" y1="9" x2="9" y2="9"/>'));
    expect(parts.map((p) => p.key).slice(0, 3)).toEqual(['tree/0', 'tree/1', 'sun']);
    expect(parts[3]!.named).toBe(false);
    expect(read(svg('<line x1="0" y1="9" x2="9" y2="9"/>')).parts[0]!.key).toBe(parts[3]!.key);
  });
  it('paints by class, from the part or the group it is in', () => {
    const { parts } = read(svg('<g class="ink soft"><circle r="9"/><circle r="8" class="spot soft"/></g><path class="spot-line fine dash" d="M0 0L9 9"/><circle r="5"/>'));
    expect(parts.map((p) => p.paint)).toEqual([
      { fill: 'soft', line: 'ink', thin: false, dash: false }, { fill: 'tint', line: 'none', thin: false, dash: false },
      { fill: 'none', line: 'spot', thin: true, dash: true }, { fill: 'none', line: 'ink', thin: false, dash: false },
    ]);
  });
  it('puts transforms where they were meant', () => {
    near(box(one('<g transform="translate(100 50)"><rect width="10" height="10" transform="rotate(90)"/></g>')), [90, 50, 100, 60]);
    near(box(read(svg('<circle cx="50" cy="50" r="10"/>', 'viewBox="0 0 100 100"')).parts[0]!), [160, 160, 240, 240]);
  });
  it('works a size into the outline, so that a line keeps its weight, and leaves shifts and turns apart', () => {
    expect(one('<path id="a" transform="translate(100 60) scale(3)" d="M0 0L10 5"/>')).toMatchObject({ nums: [0, 0, 30, 15], turns: [{ how: 'move', n: [100, 60] }] });
    expect(one('<g transform="scale(2)"><path transform="rotate(30 10 20)" d="M0 0L10 5"/></g>')).toMatchObject({ nums: [0, 0, 20, 10], turns: [{ how: 'turn', n: [30, 20, 40] }] });
    const bend = 'M10 40C20 0 60 0 70 40Q90 60 70 80A30 18 0 0 1 20 90A12 30 25 1 0 10 60Z', plain = one(`<path d="${bend}"/>`);
    type Said = Parameters<typeof matrixOf>[0]; const size = (x: number, y = x) => ({ how: 'size' as const, n: [x, y] }), turn = (a: number, x = 0, y = 0) => ({ how: 'turn' as const, n: [a, x, y] }), move = (x: number, y: number) => ({ how: 'move' as const, n: [x, y] }), matrix = (...n: number[]) => ({ how: 'matrix' as const, n });
    const said = { move: 'translate', size: 'scale', turn: 'rotate', matrix: 'matrix' };
    for (const list of [[size(2)], [move(10, 5), size(-1, 1)], [turn(30, 100, 100), size(1.5)], [size(2), turn(40, 10, 10), move(5, 5)], [size(-1, 1), turn(50, 20, 0)], [size(1, -1), move(3, 9), turn(-70)], [matrix(0.8, 0.6, -0.6, 0.8, 10, 20)], [size(2, 1), turn(30)], [turn(20), size(1, 3)], [matrix(1, 0.3, 0.2, 1, 0, 0)], [move(9, 9), matrix(-1, 0, 0, 1, 4, 4), size(0.5)]] as Said[]) {
      const words = list.map((t) => `${said[t.how]}(${t.n.join(' ')})`).join(' '), got = outline(one(`<path transform="${words}" d="${bend}"/>`), 12).flatMap((r) => r.at), m = matrixOf(list), want = runs(plain.ops, plain.nums, 12).flatMap((r) => r.at).map((q) => apply(m, q));
      // Whichever way it was worked out, every point of it is on the outline as a browser would have drawn it.
      for (const [x, y] of got) expect(Math.min(...want.map((q) => Math.hypot(q[0] - x, q[1] - y))), words).toBeLessThan(2.5);
    }
  });
  it('keeps a label upright and its own size, wherever what it belongs to goes', () => {
    expect(one('<g transform="translate(50 0) rotate(90) scale(4)"><text class="label" x="10" y="0">pin</text></g>')).toMatchObject({ ops: 'T', turns: [], nums: [50, 40] });
    expect(one('<g transform="rotate(20)"><text class="word" x="10" y="0">pin</text></g>').turns).toHaveLength(1);
  });
  it('gives touching parts one beat and others their own', () => {
    const { parts } = read(svg('<circle id="hail" class="sink" cx="50" cy="50" r="10"/><path id="minus" class="sink" d="M45 50H55"/><circle id="other" class="sink" cx="250" cy="50" r="10"/>'));
    expect(parts[0]!.beat).toBe(parts[1]!.beat); expect(parts[2]!.beat).not.toBe(parts[0]!.beat);
  });
  it('says the same thing after being written down and read again', () => {
    for (const { svg: s } of JSON.parse(readFileSync('test/fixtures/steps.json', 'utf8')).steps) {
      const { parts, odd } = read(s), again = read(write(parts)); expect(odd).toEqual([]); expect(again.odd).toEqual([]);
      expect(again.parts.map((p) => [p.ops, p.paint, p.words, p.motion])).toEqual(parts.map((p) => [p.ops, p.paint, p.words, p.motion]));
      expect(again.parts.filter((p) => p.named).map((p) => p.key)).toEqual(parts.filter((p) => p.named).map((p) => p.key));
    }
  });
});

describe('a hostile drawing', () => {
  const kept = (s: string) => write(read(s).parts);
  it('loses everything but its shapes', () => {
    const nasty = svg(`<script>alert(1)</script><style>*{display:none}</style><foreignObject width="400" height="400"><body xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror=alert(1)><circle r="9"/></body></foreignObject>
      <a href="javascript:alert(1)"><circle id="bait" r="50"/></a><image href="https://example.test/x.png" width="9" height="9"/><use href="#x"/><animate attributeName="href" to="javascript:alert(1)"/>
      <circle id="ok" onclick="alert(1)" onload='alert(2)' style="fill:url(https://example.test/x)" fill="url(#x)" filter="url(https://example.test)" class="ink evil" cx="200" cy="200" r="40"><animate attributeName="r" to="999"/></circle>
      <text id="t" x="20" y="20" class="label">&lt;script&gt;hi&lt;/script&gt;</text>`);
    const out = kept(nasty);
    expect(out).toBe('<svg viewBox="0 0 400 400"><path id="ok" class="ink" d="M160 200A40 40 0 0 1 240 200A40 40 0 0 1 160 200Z"/><text id="t" class="label" x="20" y="20">&lt;script&gt;hi&lt;/script&gt;</text></svg>');
    expect(read(nasty).odd).toEqual(expect.arrayContaining(['<script>', '<style>', '<foreignobject>', '<a>', '<image>', '<use>', '<animate>']));
  });
  it('cannot smuggle markup through an id, a class, a number or a word', () => {
    const out = kept(svg(`<circle id='a"><script>' class='ink" onload="x' cx='1e999' cy='NaN' r='30'/><text x="1" y="1">"&quot;&#60;b&#62;&#x3c;</text><path d="M0 0L10 10 url(javascript:1)"/>`));
    expect(out).not.toMatch(/script|onload|<b>|javascript/); expect(out).toContain('&lt;b&gt;&lt;');
  });
  it('is cut short when it is enormous, and never slow', () => {
    const at = performance.now();
    const many = read(svg('<circle class="ink" cx="9" cy="9" r="5"/>'.repeat(50_000)));
    expect(many.parts.length).toBeLessThanOrEqual(300); expect(many.odd).toContain('far too much of it');
    const long = read(svg(`<path d="M0 0${'L9 9'.repeat(200_000)}"/>`)); expect(long.parts.reduce((n, p) => n + p.nums.length, 0)).toBeLessThanOrEqual(12_000);
    read('<g>'.repeat(30_000)); read('<'.repeat(80_000)); read(`<path d="${'1'.repeat(79_000)}"/>`); read(`<g ${'a'.repeat(79_000)}`); read(`<g ${'a '.repeat(39_000)}>`); read(svg(`<g transform="${'rotate('.repeat(9_000)}"><circle r="4"/></g>`)); read('<text>'.repeat(13_000)); read(`<text>${'&amp'.repeat(19_000)}</text>`);
    for (const p of read(svg('<circle r="1e12" cx="-1e300"/>')).parts) expect(Math.max(...p.nums.map(Math.abs))).toBeLessThanOrEqual(8_000);
    expect(performance.now() - at).toBeLessThan(1500);
  });
});

describe('labels', () => {
  const label = (parts: Part[], key: string) => parts.find((p) => p.key === key)!;
  it('move off a line and off each other to the nearest clear place', () => {
    const { parts } = read(svg('<line id="ground" class="ink" x1="20" y1="200" x2="380" y2="200"/><text id="a" x="100" y="205">ground</text><text id="b" x="110" y="190">also here</text>'));
    const [after] = settle([parts]), a = textBox(label(after!, 'a')), b = textBox(label(after!, 'b')), things = obstacles(after!);
    expect(over(a, b)).toBe(false); expect(crowding(a, things)).toBeLessThan(10); expect(crowding(b, things)).toBeLessThan(10);
    expect(Math.abs(label(after!, 'a').nums[1]! - 205)).toBeLessThan(40);
  });
  it('that already sit well are left alone, and settling twice changes nothing', () => {
    const steps = JSON.parse(readFileSync('test/fixtures/steps.json', 'utf8')).steps.map((s: { svg: string }) => read(s.svg).parts) as Part[][];
    const once = settle(steps); expect(settle(once)).toEqual(once);
  });
});
