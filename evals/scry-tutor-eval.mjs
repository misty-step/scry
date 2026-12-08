import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const run = spawnSync(
  'go',
  ['test', '-json', '-count=1', '-timeout=120s', '-run=^TestTutorEvalBattery$', './internal/tutor'],
  {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  },
);

const name = 'TestTutorEvalBattery';
const cases = new Map();
const diagnostics = [];
for (const line of (run.stdout ?? '').trim().split('\n').filter(Boolean)) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    diagnostics.push(line);
    continue;
  }
  if (event.Test?.startsWith(name + '/')) {
    const scenario = event.Test.slice(name.length + 1);
    const result = cases.get(scenario) ?? { scenario, status: 'incomplete', diagnostic: [] };
    if (['pass', 'fail', 'skip'].includes(event.Action)) result.status = event.Action;
    if (event.Action === 'output' && !event.Output.trim().startsWith('--- ')) {
      result.diagnostic.push(event.Output.trimEnd());
    }
    cases.set(scenario, result);
  } else if (['build-output', 'output'].includes(event.Action)) {
    diagnostics.push(event.Output.trimEnd());
  }
}
const results = [...cases.values()].map(({ diagnostic, ...result }) =>
  result.status === 'pass' || diagnostic.length === 0 ? result : { ...result, diagnostic });
const passed = results.filter(({ status }) => status === 'pass').length;
const ok = run.status === 0 && results.length >= 16 && passed === results.length;
const report = {
  battery: 'scry-tutor-1',
  mode: 'deterministic',
  ok,
  total: results.length,
  passed,
  failed: results.length - passed,
  cases: results,
};
if (!ok) {
  report.diagnostics = [...diagnostics, run.stderr?.trim(), run.error?.message].filter(Boolean);
}
console.log(JSON.stringify(report, null, 2));
process.exitCode = ok ? 0 : 1;
