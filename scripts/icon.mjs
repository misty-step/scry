// Draws the app's icons from the same grains as every picture: a ball that is coming apart, or coming together.
//   node scripts/icon.mjs            writes them to src/web/public
//   node scripts/icon.mjs --try DIR  draws candidates to look at
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { stipple } from '../src/server/make/stipple.ts';
import { readGrains, hash } from '../src/web/grains/set.ts';

const S = 512;
/** A lit ball: pale at the upper left, dark round the lower right, with a rim that never quite closes. */
function ball(contrast = 1) {
  const data = new Uint8Array(S * S * 4), R = S * 0.41;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x - S / 2) / R, dy = (y - S / 2) / R, d = Math.hypot(dx, dy), o = (y * S + x) * 4; if (d > 1) continue;
    const z = Math.sqrt(1 - d * d), lit = Math.max(0, dx * -0.52 + dy * -0.62 + z * 0.6), rim = Math.pow(d, 7) * 0.5, dark = Math.min(1, 0.16 + (1 - lit) * 0.86 * contrast + rim), v = Math.round(255 * (1 - dark));
    data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
  }
  return { width: S, height: S, data };
}

/** Grains as circles in a 100 by 100 square. `hold` is the share in place; the rest ride the wind to the upper right. */
export function grains({ n, hold, size, reach = 26, spot = 0.05, seed = 5 }) {
  const raw = stipple(ball(), 'ink', n, seed), set = readGrains(raw.buffer, Infinity, seed), out = [];
  for (let i = 0; i < set.count; i++) {
    let x = set.at[i * 2] * 100, y = set.at[i * 2 + 1] * 100, r = size * (0.62 + 0.8 * set.look[i * 2]), red = false;
    const loose = set.letsGo[i] - hold;
    if (loose > 0) { const t = Math.pow(loose / (1 - hold), 1.25), a = hash(i + 3), b = hash(i + 9); x += t * reach * (0.55 + 0.9 * a); y -= t * reach * (0.1 + 0.75 * b) - (a - 0.5) * 5 * t; r *= 1 - 0.45 * t; red = hash(i + 21) < spot + t * 0.42; }
    out.push({ x, y, r, red });
  }
  return out;
}
const draw = (list, { ink, red, paper, scale = 1, dx = 0, dy = 0, round = 0 }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${paper ? `<rect width="100" height="100" rx="${round}" fill="${paper}"/>` : ''}<g transform="translate(${50 + dx} ${50 + dy}) scale(${scale}) translate(-50 -50)">${['ink', 'red'].map((k) => `<path fill="${k === 'red' ? red : ink}" d="${list.filter((g) => g.red === (k === 'red')).map(({ x, y, r }) => `M${(x - r).toFixed(2)} ${y.toFixed(2)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(2 * r).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-2 * r).toFixed(2)} 0`).join('')}"/>`).join('')}</g></svg>`;

const LIGHT = { ink: '#101012', red: '#d9330f', paper: '#ffffff' }, DARK = { ink: '#f3f3f0', red: '#ff6443', paper: '#0b0b0d' };
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL, executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium' });
const page = await browser.newPage();
const png = async (svg, px, path, clear = false) => { await page.setViewportSize({ width: px, height: px }); await page.setContent(`<style>*{margin:0}svg{display:block;width:${px}px;height:${px}px}</style>${svg}`); await page.screenshot({ path, omitBackground: clear }); };

const large = grains({ n: 640, size: 1.42, hold: 0.7, reach: 21 }), small = grains({ n: 150, size: 2.7, hold: 0.74, reach: 24, spot: 0, seed: 11 });
const big = (look, scale) => draw(large, { ...look, scale, dx: -3.4 * scale, dy: 3 * scale }), tiny = (look, scale) => draw(small, { ...look, scale, dx: -3 * scale, dy: 3 * scale });

if (process.argv.includes('--try')) {
  const dir = process.argv[process.argv.indexOf('--try') + 1], one = (svg, px, round = 0.225) => `<div style="width:${px}px;height:${px}px;border-radius:${px * round}px;overflow:hidden">${svg.replace('<svg ', `<svg width="${px}" height="${px}" `)}</div>`;
  await page.setViewportSize({ width: 1180, height: 420 });
  await page.setContent(`<style>*{margin:0;box-sizing:border-box}svg{display:block}body{background:#8d99a6;padding:24px;display:flex;flex-wrap:wrap;gap:24px;align-items:end}</style>${[LIGHT, DARK].map((l) => one(big(l, 0.86), 360) + one(big(l, 0.86), 120) + one(big(l, 0.86), 60) + one(tiny(l, 1.06), 48) + one(tiny(l, 1.06), 32) + one(tiny(l, 1.06), 16)).join('')}`);
  await page.screenshot({ path: join(dir, 'icons.png') });
} else {
  const to = (name) => new URL(`../src/web/public/${name}`, import.meta.url).pathname, clear = { ...LIGHT, paper: '' };
  // The browser tab follows light and dark by itself.
  await writeFile(to('favicon.svg'), tiny(clear, 1.08).replace('<g ', '<style>@media(prefers-color-scheme:dark){path:first-of-type{fill:#f3f3f0}path:last-of-type{fill:#ff6443}}</style><g '));
  await png(big(LIGHT, 0.86), 192, to('icon-192.png')); await png(big(LIGHT, 0.86), 512, to('icon-512.png')); await png(big(LIGHT, 0.86), 180, to('apple-touch-icon.png'));
  await png(big(LIGHT, 0.68), 512, to('icon-maskable-512.png'));
  await png(tiny({ ink: '#fff', red: '#fff' }, 1.02), 96, to('badge-96.png'), true);
}
await browser.close();
