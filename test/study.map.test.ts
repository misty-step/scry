import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countryAt, project, readOutline, unproject, widthOf } from '../src/web/study/place/outline.ts';
import { dots } from '../src/web/study/place/stipple.ts';

const file = readFileSync(new URL('../src/web/study/place/world.bin', import.meta.url)), o = readOutline(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const at = (lon: number, lat: number) => { const c = countryAt(o, ...project([lon, lat])); return c === undefined ? 'sea' : o.countries[c]!.name; };

describe('the world a question is answered on', () => {
  it('knows which country a place is in, and what is sea', () => {
    expect([at(-74.07, 4.71), at(-21.9, 64.13), at(106.9, 47.9), at(151.2, -33.6), at(2.35, 48.85), at(28.2, -29.5)]).toEqual(['Colombia', 'Iceland', 'Mongolia', 'Australia', 'France', 'Lesotho']);
    expect([at(-30, 0), at(150, 0), at(51, 42)]).toEqual(['sea', 'sea', 'sea']);
  });
  it('turns a point on the map back into the same place', () => { for (const p of [[-74.07, 4.71], [179, -17], [0, 80]] as const) { const [lon, lat] = unproject(project(p)); expect(lon).toBeCloseTo(p[0], 6); expect(lat).toBeCloseTo(p[1], 6); } });
  it('draws a distance larger away from the equator', () => { expect(widthOf(400, project([0, 60])[1]) / widthOf(400, 0.5)).toBeCloseTo(2, 2); });
  it('only adds grains when you come closer, and never more than a phone can draw', () => {
    // A screen shows about nine of the finest squares, so one square may not hold too many.
    for (const n of [0, 1, 2, 3]) { let most = 0; for (let i = 0; i < 2 ** n; i++) for (let j = 0; j < 2 ** n; j++) most = Math.max(most, dots(o, n, i, j).count); expect(most).toBeGreaterThan(1500); expect(most).toBeLessThan(7000); }
    const old = dots(o, 1, 0, 0), next = dots(o, 2, 0, 0), stood = new Set<string>(); for (let k = 0; k < old.count; k++) stood.add(`${old.at[k * 2]},${old.at[k * 2 + 1]}`);
    for (let k = 0; k < next.count; k++) expect(stood.has(`${next.at[k * 2]},${next.at[k * 2 + 1]}`)).toBe(false);
  });
  it('can light one country by itself', () => {
    const it = o.countries.findIndex((c) => c.name === 'Madagascar'), [x, y] = project([46, -19]), one = dots(o, 3, Math.floor(x * 8), Math.floor(y * 8), it);
    expect(one.count).toBeGreaterThan(80); for (let k = 0; k < one.count; k++) { const [lon, lat] = unproject([one.at[k * 2]!, one.at[k * 2 + 1]!]); expect(lon).toBeGreaterThan(42.5); expect(lon).toBeLessThan(51); expect(lat).toBeLessThan(-11); }
  });
});

/** As much of a browser as it takes to draw. Frames are run by hand, 16 ms apart, and each says how often it was drawn. */
async function screen(w = 390, h = 600) {
  const due = new Map<number, FrameRequestCallback>(), on = new Map<string, (e: unknown) => void>(); let now = 0, drawn = 0, id = 0;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { due.set(++id, f); return id; }); vi.stubGlobal('cancelAnimationFrame', (n: number) => due.delete(n)); vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} })); vi.stubGlobal('devicePixelRatio', 1); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); vi.stubGlobal('document', new EventTarget());
  const gl = new Proxy({}, { get: (_, name) => (name === 'clear' ? () => { drawn++; } : () => ({})) }), el = { clientWidth: w, clientHeight: h, addEventListener: (type: string, f: (e: unknown) => void) => on.set(type, f), removeEventListener() {}, getContext: () => gl, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const [{ Board }, { Chart }] = await Promise.all([import('../src/web/study/place/board.ts'), import('../src/web/study/place/chart.ts')]);
  /** A finger that lands, moves by so much every 16 ms, and lifts. `over`: what it lands on. */
  const drag = (from: [number, number], step: [number, number], times: number, over: unknown = null) => { const say = (type: string, n: number) => on.get(type)!({ pointerId: 1, pointerType: 'touch', button: 0, target: { closest: () => over }, clientX: from[0] + step[0] * n, clientY: from[1] + step[1] * n, timeStamp: n * 16, type }); say('pointerdown', 0); for (let n = 1; n <= times; n++) say('pointermove', n); say('pointerup', times); };
  return { Board, Chart, el: el as never, drag, frame: () => { drawn = 0; now += 16; const run = [...due.values()]; due.clear(); for (const f of run) f(now); return drawn; } };
}
describe('moving over the map', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('draws each frame once, takes the time it says, and then rests', async () => {
    const { Board, Chart, el, frame } = await screen(), extent = { x0: 0, x1: 1, y0: 0.08, y1: 0.718, round: true, most: 44 }, still = () => { let n = 0; for (let k = frame(); k; k = frame()) { expect(k).toBe(1); n++; } return n * 16; };
    let move = (_: number) => false; const chart = new Chart(el, (ms) => move(ms), () => {}, () => {}), board = new Board(el, extent, { view: () => chart.view, box: () => chart.box, look: (v) => chart.look(v), tap() {} }); move = (ms) => board.step(ms);
    chart.look(board.whole()); chart.show({ outline: o, extent }); expect(still()).toBeGreaterThan(850);
    const [x, y] = project([178, -17.8]); board.fly({ x, y, scale: 5000 }, 760); const ms = still(); expect(ms).toBeGreaterThan(740); expect(ms).toBeLessThan(860); expect(chart.view.x).toBeCloseTo(x, 9);
    // A country that has not come home whole goes on drifting, once a frame.
    board.fly(board.whole(), 400); chart.light([{ set: dots(o, 1, 1, 1), size: 2, share: 0.5 }], 600); for (let n = 0; n < 80; n++) expect(frame()).toBe(1);
  });
  it('follows a finger, glides on when it is thrown, and comes back from past an edge', async () => {
    const { Board, Chart, el, frame, drag } = await screen(), extent = { x0: 0, x1: 1, y0: 0.08, y1: 0.718, round: true, most: 44 }, rest = () => { let n = 0; while (frame()) n++; return n * 16; };
    let move = (_: number) => false; const chart = new Chart(el, (ms) => move(ms), () => {}, () => {}), board = new Board(el, extent, { view: () => chart.view, box: () => chart.box, look: (v) => chart.look(v), tap() {} }); move = (ms) => board.step(ms);
    chart.look(board.whole()); chart.show({ outline: o, extent }); rest(); const { x, y, scale } = chart.view, px = (v: { x: number; y: number }) => [Math.round((x - v.x) * scale), Math.round((v.y - y) * scale)];
    // Ten pixels a frame to the right and a little up. The world goes round, so there is no edge that way, but there is one below it.
    drag([100, 300], [10, -4], 12); const [far, up] = px(chart.view); expect(far).toBe(120); expect(up).toBeGreaterThan(15); expect(up).toBeLessThan(48);
    expect(rest()).toBeLessThan(2000); const [on, back] = px(chart.view); expect(on).toBeGreaterThan(far! + 120); expect(on).toBeLessThan(far! + 260); expect(back).toBe(0);
    // The pin has a finger of its own.
    const still = { ...chart.view }; drag([100, 300], [10, 0], 12, {}); rest(); expect(chart.view).toEqual(still);
  });
});
