import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { Curriculum, prose, source } from '../../src/shared/overmind.ts';

const Sunday = Curriculum.safeExtend({
  wins: z.array(z.strictObject({
    title: prose(80), framing: prose(300), result: prose(350), source,
  })).min(2).max(3),
}).refine(w => {
  const n = w.topics.flatMap(t => t.cards).filter(c => c.framing).length;
  return n >= 2 && n <= 3;
}, 'Give two or three cards a before and after.');

export function review(data: unknown) {
  const parsed = Sunday.safeParse(data);
  if (!parsed.success) throw new Error('Check the reviewed Sunday fields at ' +
    parsed.error.issues.map(i => i.path.join('.') || 'root').join(', ') + '. No private content or extra fields allowed.');
  return parsed.data;
}

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

// A fixed center survives as the paths around it change.
function orbit() {
  const dots = [];
  for (let ring = 0; ring < 12; ring++) {
    for (let n = 0; n < 64; n++) {
      const angle = n * Math.PI / 32 + ring * .055;
      const radius = 40 + ring * (6.5 + Math.cos(angle * 2 + ring * .2) * 2.4);
      const x = 150 + Math.cos(angle) * radius, y = 140 + Math.sin(angle) * radius;
      dots.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2.5 - ring * .13).toFixed(1)}" opacity="${(.62 + .36 * Math.sin(angle - ring * .36)).toFixed(2)}"/>`);
    }
  }
  return `<svg aria-hidden="true" viewBox="0 0 300 280" fill="currentColor"><circle cx="150" cy="140" r="15"/>${dots.join('')}</svg>`;
}

type Week = ReturnType<typeof review>;
export function render(week: Week, introduced?: Set<string>) {
  const all = week.topics.flatMap(t => t.cards), slips = all.filter(c => c.framing);
  const focus = slips[0]!, count = introduced?.size ?? all.length;
  const values = {
    date: new Date(week.sunday).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
    font: readFileSync(new URL('../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', import.meta.url)).toString('base64'),
    license: read('../../node_modules/@fontsource-variable/geist/LICENSE').replaceAll('--', '—'),
    figure: orbit(), focus: escape(focus.title), principle: escape(focus.claim),
    winsCount: week.wins.length, slipsCount: slips.length, cardCount: count === 1 ? '1 card' : count + ' cards',
    wins: week.wins.map((w, i) => `<article class="win"><span class="number">0${i+1}</span><h3>${escape(w.title)}</h3>
      <p><strong>${escape(w.framing)}</strong> ${escape(w.result)}</p></article>`).join(''),
    slips: slips.map(c => `<article class="slip"><h3>${escape(c.title)}</h3><div class="pair">
      <div><small>Original wording</small><blockquote>“${escape(c.framing!.before)}”</blockquote></div>
      <div><b>Suggested rewrite</b><blockquote>“${escape(c.framing!.after)}”</blockquote></div>
      </div><p>${escape(c.counterfactual)}</p></article>`).join(''),
    queue: introduced ? 'New in Scry this week' : 'Scry preview · unsynced',
    cards: introduced?.size === 0 ? '<p>No new cards in this batch for the week.</p>' :
      '<p>Pick a question. Say your answer before you open the comparison.</p>' + week.topics.map(t => {
        const cards = t.cards.filter(c => !introduced || introduced.has(c.key));
        if (!cards.length) return '';
        return `<h3>${escape(t.title)}</h3>` + cards.map(c => `<details><summary>${escape(c.title)}</summary>
          <p>${escape(c.prompt)}</p><details><summary>Compare your answer</summary>
          <p>${escape(c.answer)}</p><p>${escape(c.example)}</p><p>${escape(c.counterfactual)}</p></details></details>`).join('');
      }).join(''),
    sources: [...week.wins, ...all].map(row => `<p><strong>${escape(row.title)}</strong> · ${escape(row.source)}</p>`).join(''),
  };
  return read('stage.html').replace(/{{(\w+)}}/g, (_, k: keyof typeof values) => {
    if (!Object.hasOwn(values, k)) throw new Error('Unknown Stage template field.');
    return String(values[k]);
  });
}
