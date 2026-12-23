/** Going from page to page and back, in a browser made of a list of addresses. And what is kept on the device for when there is no connection. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const page = new EventTarget(), list = ['/library']; let at = 0;
const place = { get pathname() { return list[at]!; }, origin: 'http://scry.test', search: '' }, tell = (name: string) => page.dispatchEvent(new Event(name));
const open = (path: string) => { list.splice(at + 1); list.push(path); at++; tell('pushState'); }, move = (by: number) => { at += by; tell('popstate'); };
const shelves = new Map<string, Map<string, Response>>(), stored = new Map<string, string>([['scry.me', JSON.stringify({ email: 'someone@example.test' })]]);
Object.assign(globalThis, {
  window: globalThis, location: place, history: { back: () => move(-1) }, innerHeight: 800, innerWidth: 400,
  addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  document: Object.assign(new EventTarget(), { hidden: false, querySelector: () => null, documentElement: { classList: { contains: () => false } } }),
  localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) },
  caches: { open: async (name: string) => { const s = shelves.get(name) ?? new Map<string, Response>(); shelves.set(name, s); return { match: async (k: string) => s.get(k)?.clone(), put: async (k: string, r: Response) => { s.delete(k); s.set(k, r); }, delete: async (k: string) => s.delete(k), keys: async () => [...s.keys()] }; } },
});
const { before, cameBack, goBack, let_go, pick_up } = await import('../src/web/library/grow.ts'), { forget, lessonOf, library } = await import('../src/web/library/kept.ts'), { client } = await import('../src/web/lib/data.ts');

describe('the way back', () => {
  const gone: string[] = [], back = () => goBack('/library', (to) => { gone.push(to); open(to); });
  beforeEach(() => { gone.length = 0; });
  it('is to where a page belongs when nothing came before it', () => { expect(before()).toBeNull(); back(); expect(gone).toEqual(['/library']); });
  it('is to the page before, the way the browser itself goes back', () => {
    open('/topic/t_1'); open('/idea/i_1'); expect(before()).toBe('~/topic/t_1'); expect(cameBack()).toBe(false); back(); expect(gone).toEqual([]); expect(place.pathname).toBe('/topic/t_1'); expect(cameBack()).toBe(true); expect(before()).toBe('~/library');
    move(1); expect(place.pathname).toBe('/idea/i_1'); expect(before()).toBe('~/topic/t_1'); open('/idea/i_2'); expect(cameBack()).toBe(false); expect(before()).toBe('~/idea/i_1');
  });
  it('is not guessed after a jump over several pages', () => { move(-3); expect(before()).toBeNull(); });
});

describe('a picture that goes along', () => {
  const el = (top: number, side = 90) => ({ getBoundingClientRect: () => ({ left: 10, top, right: 10 + side, bottom: top + side, width: side, height: side }) }) as unknown as Element;
  it('is picked up once, where it was, and only by the page that follows', () => {
    let_go('i_1', el(200)); expect(pick_up('i_2')).toBeNull(); expect(pick_up('i_1')).toEqual({ x: 10, y: 200, side: 90 }); expect(pick_up('i_1')).toBeNull();
    let_go('i_1', el(200)); const late = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000); expect(pick_up('i_1')).toBeNull(); late.mockRestore();
  });
  it('stays behind when it could not be seen', () => { let_go('i_3', el(-200)); expect(pick_up('i_3')).toBeNull(); let_go('i_3', el(900)); expect(pick_up('i_3')).toBeNull(); });
});

describe('what is kept on the device', () => {
  it('gives a lesson back when it cannot be fetched, and only to the one it was kept for', async () => {
    vi.useFakeTimers(); const lesson = { id: 'l_1', body: { kind: 'steps', steps: [] } }; vi.stubGlobal('fetch', async () => Response.json(lesson)); expect(await lessonOf('l_1')).toEqual(lesson); await vi.advanceTimersByTimeAsync(3000); vi.useRealTimers();
    expect([...shelves.keys()]).toEqual(['scry-library']); vi.stubGlobal('fetch', async () => { throw new TypeError('no connection'); });
    client.clear(); expect(await lessonOf('l_1')).toEqual(lesson); client.clear(); await expect(lessonOf('l_2')).rejects.toMatchObject({ code: 'offline' });
    stored.set('scry.me', JSON.stringify({ email: 'another@example.test' })); client.clear(); await expect(lessonOf('l_1')).rejects.toMatchObject({ code: 'offline' });
  });
  it('is without a topic as soon as that is taken out', async () => {
    vi.useFakeTimers(); let topics = [{ id: 't_1' }, { id: 't_2' }]; vi.stubGlobal('fetch', async () => Response.json({ topics }));
    const kept = async () => { await vi.advanceTimersByTimeAsync(3000); const all = [...shelves.get('scry-library')!].filter(([as]) => as.includes('another%40example.test/library/')); expect(all).toHaveLength(1); return ((await all[0]![1].clone().json()) as { topics: { id: string }[] }).topics.map((t) => t.id); };
    await library(); expect(await kept()).toEqual(['t_1', 't_2']); topics = [{ id: 't_2' }]; await client.invalidateQueries(); forget('topic', 't_1'); expect(await kept()).toEqual(['t_2']); vi.useRealTimers();
  });
  it('is not written down for someone who signed out in the meantime', async () => {
    vi.useFakeTimers(); shelves.clear(); vi.stubGlobal('fetch', async () => Response.json({ topics: [] })); await client.invalidateQueries(); await library(); stored.delete('scry.me'); await vi.advanceTimersByTimeAsync(3000); expect([...(shelves.get('scry-library') ?? [])]).toEqual([]); vi.useRealTimers();
  });
});
