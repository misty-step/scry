import { accessSync, constants, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { connect } from '../src/cli/api.ts';
import { review, render } from './overmind/brief.ts';

async function run([mode, from, to, ...extra]) {
  if (!['preview', 'sync'].includes(mode) || !from || !to?.endsWith('.html') || extra.length)
    throw new Error('Usage: node scripts/overmind-curriculum.mjs preview|sync WEEK.json NEW.html');
  if (lstatSync(to, { throwIfNoEntry: false })) throw new Error('Choose a new HTML file. Existing files stay private and untouched.');
  accessSync(dirname(to), constants.W_OK);
  const raw = readFileSync(from, 'utf8');
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('Invalid JSON in the weekly file.'); }
  const week = review(data);
  const { wins, ...curriculum } = week;
  let introduced;
  if (mode === 'sync') {
    if (!process.env.SCRY_URL) throw new Error('Set SCRY_URL explicitly to your private Scry.');
    const url = new URL(process.env.SCRY_URL);
    if (url.username || url.password || url.search || url.hash ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))))
      throw new Error('Use HTTPS or loopback without credentials or query parameters.');
    const api = connect({ env: process.env });
    const receipt = await api.call('sync_overmind', curriculum);
    const keys = week.topics.flatMap(t => t.cards.map(c => c.key));
    if (receipt.cards?.length !== keys.length || !keys.every((key, n) => {
      const c = receipt.cards[n];
      return c.key === key && c.idea && /^\d{4}-\d\d-\d\d$/.test(c.introduced) && ['created', 'updated', 'unchanged'].includes(c.status);
    })) throw new Error('Scry returned an incomplete receipt. Check the library before retrying.');
    introduced = new Set(receipt.cards.filter(c => c.introduced === week.sunday).map(c => c.key));
    console.log(JSON.stringify(receipt));
  }
  writeFileSync(to, render(week, introduced), { flag: 'wx', mode: 0o600 });
}
run(process.argv.slice(2)).catch(e => {
  console.error(e.code === 'ERR_INVALID_URL' ? 'Invalid SCRY_URL.' : e.message);
  process.exitCode = e.exit || 1;
});
