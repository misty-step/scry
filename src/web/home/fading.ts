/** Six ideas at different strengths, taken forward in time by the same rule as in the library. */
import { recallAt } from '../../shared/memory';
import type { Ink } from '../../shared/types';
import { GRAIN_BYTES, readGrains } from '../grains/set';
import { paint } from '../grains/tiles';
import { at } from '../lib/mount';
import { fade, inksOf } from '../lib/look';
import { daysAt, MOMENTS } from '../library/time';

/** How firmly each is known, in days: from learned this week to known for a year. */
const FIRM = [9, 60, 3, 25, 400, 150], DAY = 86_400_000, EACH = 2400 * GRAIN_BYTES;
const items = [...document.querySelectorAll('.fading li')].map((li, n) => ({ canvas: li.querySelector('canvas')!, title: li.querySelector('span')!, memory: { s: FIRM[n]!, f: FIRM[n]! / 4, d: 5, at: 0, reps: 5 } }));
const range = document.querySelector<HTMLInputElement>('#ahead')!, says = document.querySelector<HTMLOutputElement>('.time output')!, dark = matchMedia('(prefers-color-scheme: dark)');
let sets: ReturnType<typeof readGrains>[] = [];

const inWords = (days: number) => (days < 0.6 ? 'Now' : days < 1.6 ? 'Tomorrow' : days < 12 ? `In ${Math.round(days)} days` : days < 58 ? `In ${Math.round(days / 7)} weeks` : days < 350 ? `In ${Math.round(days / 30.4)} months` : 'In a year');
function draw() {
  const x = Number(range.value), days = daysAt(x); let left = 0;
  items.forEach((it, n) => { const hold = recallAt(it.memory, days * DAY); left += hold; it.title.style.fontFamily = fade(hold); if (sets[n]) paint({ canvas: it.canvas, set: sets[n], hold, inks: inksOf(it.canvas.dataset.ink as Ink), seed: 11 + n * 13 }); });
  range.style.setProperty('--x', String(x)); says.textContent = inWords(days); range.setAttribute('aria-valuetext', `${inWords(days)}: about ${Math.round(left)} of 6 left`);
}
async function load() {
  const bytes = await fetch(at(`home/six.${dark.matches ? 'glow' : 'ink'}`)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null); if (!bytes) return;
  sets = items.map((_, n) => readGrains(bytes.slice(n * EACH, (n + 1) * EACH), Infinity, 11 + n * 13)); draw();
}
range.addEventListener('input', () => { touched = true; draw(); }); dark.addEventListener('change', () => void load()); addEventListener('resize', draw);

/** Once, when it is first seen, time runs a little by itself, so that what the slider does needs no explaining. */
let touched = false;
const watch = new IntersectionObserver(([e]) => {
  if (!e!.isIntersecting || !sets.length) return; watch.disconnect(); if (touched || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const start = performance.now(), to = MOMENTS[3].x, on = (t: number) => { if (touched) return; const p = Math.min(1, Math.max(0, (t - start - 500) / 2600)); range.value = String(to * (p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2)); draw(); if (p < 1) requestAnimationFrame(on); };
  requestAnimationFrame(on);
}, { threshold: 1 });
await load(); draw();
const section = document.querySelector<HTMLElement>('.fading')!;
if (sets.length) { section.dataset.ready = ''; watch.observe(range); }
else section.hidden = true;
