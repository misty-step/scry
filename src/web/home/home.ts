/** What moves on the home page. Without it everything can still be read, and every link and the box at the end still work. */
import './globe';
import { at } from '../lib/mount';

const near = (el: Element, then: () => void, margin = '600px') => { const w = new IntersectionObserver(([e]) => { if (e!.isIntersecting) { w.disconnect(); then(); } }, { rootMargin: margin }); w.observe(el); };

// ── The lesson: its scenes lie on top of each other, and the sentence in the middle of the screen says which one shows ──
const told = document.querySelector<HTMLElement>('.told-in-steps')!, steps = [...told.querySelectorAll('li')], stage = Object.assign(document.createElement('div'), { className: 'stage' }), scenes = steps.map((li) => li.querySelector('picture')!);
for (const s of scenes) stage.appendChild(s); told.insertBefore(stage, told.firstChild); told.dataset.staged = '';
let shown = -1;
const show = (n: number) => { if (n === shown) return; shown = n; scenes.forEach((s, i) => { s.toggleAttribute('data-on', i === n); }); };
show(0);
// On a phone the picture is above the words, so the line they cross to have their turn lies lower.
const wide = matchMedia('(min-width: 900px)');
const turn = () => { const line = innerHeight * (wide.matches ? 0.62 : 0.86); let n = 0; steps.forEach((li, i) => { if (li.querySelector('p')!.getBoundingClientRect().top < line) n = i; }); show(n); };
near(told, () => { stage.dataset.near = ''; for (const s of scenes) s.querySelector('img')!.loading = 'eager'; addEventListener('scroll', turn, { passive: true }); addEventListener('resize', turn); turn(); }, '0px');

// ── The six pictures and what time does to them ──
near(document.querySelector('.fading ul')!, () => void import('./fading'));

// ── The box at the end. What someone types there stays on this device until they are in: an address would be written down along the way ──
document.querySelector<HTMLFormElement>('.wish form')!.addEventListener('submit', (e) => {
  const say = new FormData(e.currentTarget as HTMLFormElement).get('learn')?.toString().trim() ?? '';
  try { if (say) localStorage.setItem('scry.wish', JSON.stringify({ say, at: Date.now() })); else localStorage.removeItem('scry.wish'); } catch { return; }
  e.preventDefault(); location.assign(at('signup'));
});
