/** The globe in the hand, and the one question a visitor can answer. The valley in it lets go by itself. What they say brings a picture of their own. */
import { GrainField } from '../grains/field';
import { readGrains, seedOf, type GrainSet } from '../grains/set';
import { at } from '../lib/mount';

interface Verdict { outcome?: 'right' | 'close' | 'miss'; answer: string; why: string; spent?: true }
const SAID = { right: 'Right', close: 'Close', miss: 'Not yet' };
const $ = <E extends Element>(q: string) => document.querySelector<E>(q)!;
const hand = $<HTMLElement>('.hand'), globe = $<HTMLElement>('.globe'), form = $<HTMLFormElement>('.try form'), field = $<HTMLTextAreaElement>('.try textarea'), note = $<HTMLElement>('.note'), face = $<HTMLElement>('.told'), calm = matchMedia('(prefers-reduced-motion: reduce)');

const got = new Map<string, Promise<GrainSet | null>>();
const picture = (path: string) => { let p = got.get(path); if (!p) got.set(path, (p = fetch(at(path)).then(async (r) => (r.ok ? readGrains(await r.arrayBuffer(), Infinity, seedOf(path)) : null)).catch(() => null))); return p; };
const VALLEY = 'home/valley.glow', TREE = 'starters/storms/5.glow';

/** Null without WebGL: then the engraving simply stays. */
let grains: GrainField | null = null, holds: 'valley' | 'tree' | null = null, letting = 0;
const seat = (share: number) => { const w = globe.clientWidth; grains?.place({ x: w / 2, y: w / 2, side: w * share, w: w * 0.8, h: w * 0.8 }, 1); };
async function begin() {
  const set = await picture(VALLEY), canvas = document.createElement('canvas'); if (!set || !document.createElement('canvas').getContext('webgl2')) return;
  globe.appendChild(canvas); grains = new GrainField(canvas); grains.colour({ ink: '#faf6e9', spot: '#ff7a55' }); seat(1); new ResizeObserver(() => seat(holds === 'tree' ? 0.8 : 1)).observe(globe);
  addEventListener('pointermove', (e) => { const { pointerType, clientX, clientY } = e as PointerEvent; if (pointerType === 'mouse') grains!.poke(clientX, clientY); }, { passive: true });
  void picture(TREE); if (holds) return void tree();
  holds = 'valley'; grains.show(set, VALLEY); grains.hold(1, 1);
  if (calm.matches) return;
  letting = window.setTimeout(() => { hand.dataset.alive = ''; letting = window.setTimeout(() => grains?.hold(0.4, 11_000), 900); }, 1200);
}
/** The picture of this question waits as dust, because seeing it would say too much. */
async function tree() { if (holds === 'tree' && hand.dataset.alive !== undefined && grains) return; holds = 'tree'; clearTimeout(letting); const set = await picture(TREE); if (!set || !grains) return; hand.dataset.alive = ''; seat(0.8); grains.show(set, TREE); grains.hold(0, 1); }
if (document.readyState === 'complete') void begin(); else addEventListener('load', () => void begin(), { once: true });

// ── The question ─────────────────────────────────────────────────────────────

const grow = () => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight}px`; };
field.addEventListener('focus', () => void tree()); field.addEventListener('input', () => { note.textContent = ''; grow(); });
field.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
$('.try .box').addEventListener('click', (e) => { if (e.target === e.currentTarget) field.focus(); });

let busy = false;
form.addEventListener('submit', async (e) => {
  e.preventDefault(); const answer = field.value.trim(); if (busy) return;
  if (!answer) { note.textContent = 'Type an answer first.'; field.focus(); return; }
  busy = true; field.readOnly = true; form.setAttribute('aria-busy', 'true'); note.textContent = 'Checking your answer…'; void tree(); grains?.judging(true);
  const verdict = await fetch(at('api/sample'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answer }), signal: AbortSignal.timeout(15_000) }).then(async (r) => (r.ok ? ((await r.json()) as Verdict) : null)).catch(() => null);
  busy = false; field.readOnly = false; form.removeAttribute('aria-busy'); note.textContent = ''; grains?.judging(false);
  if (!verdict) { note.textContent = navigator.onLine ? 'That could not be read just now. Try again in a moment.' : 'You are offline. Try again when you are back.'; return; }
  tell(verdict, answer);
});

// Someone may already be reading the answer on a slow connection.
const still = $<HTMLDetailsElement>('.still');
function offer() {
  if (still.open) return;
  still.hidden = true;
  $<HTMLElement>('.try .box').hidden = false;
  field.disabled = false;
}
if (still.open) still.addEventListener('toggle', offer); else offer();

const line = (tag: string, text: string, kind = '') => Object.assign(document.createElement(tag), { textContent: text, className: kind });
function tell({ outcome, answer, why, spent }: Verdict, said: string) {
  const missed = outcome && outcome !== 'right', again = line('button', 'Try again') as HTMLButtonElement, next = line('div', '', 'next');
  again.type = 'button'; again.addEventListener('click', () => { face.hidden = true; form.hidden = false; field.focus(); field.select(); grains?.hold(0, 600); });
  next.appendChild(line('p', spent ? 'Scry has reached today’s limit for sample answers. Yours wasn’t graded.' : missed ? 'It would come back in a few minutes.' : 'It would come back, each time after a longer break.')); if (missed) next.appendChild(again);
  face.replaceChildren(line('h3', outcome ? SAID[outcome] : 'The answer'), ...(missed ? [line('p', `You said “${said.replace(/[.\s]+$/, '')}”`, 'why said')] : []), line('p', answer, 'answer'), line('p', why, 'why'), next);
  form.hidden = true; face.hidden = false; face.focus({ preventScroll: true });
  const box = face.getBoundingClientRect();
  // Keep the offer with the answer on a phone. At large text sizes the verdict comes first.
  const offer = $('.start'), bottom = offer.getBoundingClientRect().bottom + 16;
  if (!matchMedia('(min-width: 900px)').matches && bottom > innerHeight && bottom - box.top <= innerHeight) {
    scrollBy({ top: bottom - innerHeight, behavior: calm.matches ? 'instant' : 'smooth' });
  } else if (box.top < 0 || box.bottom > innerHeight) face.scrollIntoView({ block: box.height > innerHeight ? 'start' : 'nearest' });
  grains?.hold(outcome === 'miss' ? 0.38 : outcome === 'close' ? 0.7 : 1, 900);
}
