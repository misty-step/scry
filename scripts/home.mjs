// The grains of the home page: the valley inside the globe, and the six pictures time takes apart.
//   node scripts/home.mjs <valley.png>     (the inside of the engraved globe, light on black, square)
// The hand, the glass and the landscape are the engravings of the first Scry, cut out by hand and kept as finished files beside these.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { stipple } from '../src/server/make/stipple.ts';

const web = new URL('../src/web/public/', import.meta.url).pathname, BYTES = 6, SMALL = 2400;
if (process.argv[2]) {
  const S = 700, data = execFileSync('magick', [process.argv[2], '-resize', `${S}x${S}!`, '-depth', '8', 'rgba:-'], { maxBuffer: 1e8 });
  writeFileSync(web + 'home/valley.glow', stipple({ width: S, height: S, data: new Uint8Array(data) }, 'glow'));
}
// Any first part of a picture's grains covers all of it, so a small one is simply where the file is cut. They travel together, in the order the page shows them.
const SIX = ['blue-sky/4', 'moby-dick/10', 'storms/6', 'evidence/2', 'fire-and-ice/0', 'remember/9'];
for (const mode of ['ink', 'glow']) writeFileSync(`${web}home/six.${mode}`, Buffer.concat(SIX.map((name) => readFileSync(`${web}starters/${name}.${mode}`).subarray(0, SMALL * BYTES))));
