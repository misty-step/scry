import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { connect } from '../../src/cli/api.ts';
import { readJson, stateDir, writeJson } from '../../src/cli/files.ts';
import { put, typed } from '../../src/cli/study/put.ts';
import { EXIT, Trouble } from '../../src/cli/trouble.ts';
import { pilot, type Pair } from './pilot.ts';
import { pilotLedger, score } from './score.ts';

if (process.argv[2] !== '--opt-in' || !process.stdin.isTTY) {
  console.log('Run node scripts/prerequisites/run.ts --opt-in in a terminal to try the two-day pilot.');
  process.exit(0);
}

const lines = createInterface({ input: process.stdin, output: process.stdout });
function stop() {
  lines.close();
  console.error('\nPilot stopped.');
  process.exit(EXIT.stopped);
}
// Readline takes Ctrl+C itself in a terminal, even between questions.
lines.once('SIGINT', stop);
process.once('SIGINT', stop);
const elapsed = (start: number) => Math.max(1, Math.round(performance.now() - start));
try {
  const api = connect({ env: process.env, in: process.stdin, out: process.stdout, err: process.stderr });
  const { email } = await api.call<{ email: string }>('me');
  const key = createHash('sha256').update(JSON.stringify([api.url, email])).digest('hex');
  const dir = stateDir(process.env), file = 'prerequisites-' + key + '.json';
  const pairs = readJson<Pair[]>(dir, file) ?? [];
  console.log('One of two retries gets an extra question. Come back tomorrow before studying.\nScry saves answers and timing as usual. This computer keeps the pairings.\nPress Enter if you don’t know. Ctrl+C stops the pilot.');
  const pair = await pilot(api, {
    async ask(q) {
      const p = put(q, q.id), start = performance.now();
      console.log(p.prompt);
      p.choices.forEach((c, i) => console.log(i + 1, c.text));
      for (;;) {
        const text = (await lines.question('› ')).trim();
        const reply = text ? typed(p, text) : { text: '', how: 'gave_up' as const };
        if (!('again' in reply)) return { reply, took: elapsed(start) };
        console.log(reply.again);
      }
    },
    async read(words) {
      const start = performance.now();
      await lines.question(words + '\nEnter to continue ');
      return elapsed(start);
    },
  }, pairs, () => writeJson(dir, file, pairs));
  console.log(pair ? 'Run the same command tomorrow before you study.' : 'No new pair this time.');
  const { n, keep, metrics } = score(pairs, 'pilot');
  console.log(`${n} of 30 pairs complete.`);
  if (metrics) console.log(`Recall change ${metrics.recallPP.toFixed(1)} points. Median study time change ${metrics.addedMs / 1000}s.`);
  if (keep) console.log('Both targets were met.');
  const ledger = pilotLedger(pairs);
  if (ledger) {
    const name = 'runs-' + key + '.json';
    writeJson(dir, name, ledger);
    console.log(`Study record saved in ${dir}/${name}`);
  }
} catch (e) {
  if (e instanceof Trouble) {
    // The configured address can contain private information.
    const message = e.code === 'offline' ? 'Could not reach Scry.' : e.message;
    console.error([message, e.fix].filter(Boolean).join('\n'));
    process.exitCode = e.exit;
  } else {
    console.error('The pilot could not continue. Try again later.');
    process.exitCode = EXIT.broken;
  }
} finally {
  process.off('SIGINT', stop);
  lines.close();
}
