/** What the notes and question files people keep become, before anything is stored. */
import { describe, expect, it } from 'vitest';
import { judgeHere } from '../src/shared/judge.ts';
import { convert, type NoteType } from '../src/server/bring/anki/note.ts';
import { draft, questions } from '../src/server/bring/notes.ts';

const type = (...fields: string[]): NoteType => ({ id: 1, name: 'Mine', cloze: false, fields, templates: [{ name: '', front: `{{${fields[0]}}}`, back: `{{FrontSide}}<hr id=answer>${fields.slice(1).map((f) => `<div>{{${f}}}</div>`).join('')}` }] });
const ask = (t: NoteType, values: string[], told?: string[]) => { const q = convert(t, values, [0], () => true, () => told).questions[0]!; return [q.answer, q.why, q.parts.map((p) => (p.core ? '*' : '-') + p.says).join(' ')]; };

describe('which field is the answer', () => {
  it('is the first one that could be, whatever it is called', () => {
    expect(ask(type('Quote', 'Author'), ['The unexamined life is not worth living.', 'Socrates'])[0]).toBe('Socrates');
    for (const [t, values, first] of [[type('Quote', 'Author', 'Work'), ['Hell is other people.', 'Sartre', 'No Exit'], 'Sartre'], [type('Event', 'Date', 'Place'), ['Battle of Hastings', '1066', 'Senlac Hill'], '1066'], [type('Event', 'Source', 'Date'), ['Fall of Constantinople', 'Carpenter, ch. 2', '1453'], '1453'],
      [type('Term', 'Details', 'Category'), ['Osmosis', 'Water crossing a membrane', 'Biology'], 'Water crossing a membrane'], [type('Q', 'Hint', 'A', 'Explanation'), ['Largest planet?', 'A gas giant', 'Jupiter', '318 Earths'], 'Jupiter']] as const) expect(ask(t, [...values])[0]!.split('\n')[0]).toBe(first);
    // Beside an answer that comes before them they are still remarks.
    expect(ask(type('Front', 'Back', 'Explanation'), ['Capital of Peru?', 'Lima', 'Founded in 1535'])).toEqual(['Lima', 'Founded in 1535', '*Lima']); expect(ask(type('Front', 'Back', 'More info'), ['Capital of Peru?', 'Lima', 'On the coast'])).toEqual(['Lima', 'On the coast', '*Lima']);
  });
  it('is the one that was found out, where that is known', () => {
    const people = type('Name', 'Dates', 'Known for'), ada = ['Ada Lovelace', '1815-1852', 'The first published program'];
    expect(ask(people, ada, ['Known for'])).toEqual(['The first published program', '1815-1852', '*The first published program']); expect(ask(people, ada, ['Known for', 'Dates'])[2]).toBe('*The first published program -1815-1852');
    expect(ask(people, ada, [])[2]).toBe('-1815-1852 -The first published program');
    // One note that leaves that field empty is read by the rule.
    expect(ask(people, ['Ada Lovelace', '1815-1852', ''], ['Known for'])[0]).toBe('1815-1852');
  });
});

const file = (head: string, explains = '') => draft(`---\n${head}\n---\n# X\n\n## Explanation\n${explains}\n`, 'x.md')!;
const made = (head: string, explains?: string) => questions([file(head, explains)], 'Deck', () => []).groups[0]!.items[0]!;
describe('a file that is one question', () => {
  it('says its first whole sentence, not what comes before the first full stop', () => {
    const says = (text: string) => { const i = made('id: a\nprompt: What of it?\naccepted_answers: [The answer]', text); return [i.claim, i.questions[0]!.why]; }, whole = (first: string, more = ' It was so for years.') => expect(says(first + more)).toEqual([first, first]);
    whole('The U.S. Constitution was ratified in 1788, when New Hampshire became the ninth state to approve it.'); whole('Dr. Semmelweis cut deaths from childbed fever by having doctors wash their hands.'); whole('St. Louis lies on the Mississippi, just below the mouth of the Missouri.');
    whole('Water boils at 100.5 degrees in this pot, i.e. a little late.'); whole('The armistice was signed at 5 a.m. in a railway carriage near Compiègne.'); whole('Deaths from childbed fever fell after Dr. Semmelweis had doctors wash their hands.'); whole('Is it the tilt of the axis that makes the seasons?', ' “Yes” is the answer.');
    // Too short to say anything, or no sentence at all: the answer is what the idea says.
    expect(says('About 384,400 km.')).toEqual(['The answer', 'About 384,400 km.']); expect(says('')).toEqual(['The answer', '']);
  });
  it('is said word for word only when that is what it asks', () => {
    const kind = (prompt: string, answer: string, more = '') => made(`id: a\nprompt: "${prompt}"\naccepted_answers: ["${answer}"]${more}`).questions[0]!, said = (q: ReturnType<typeof kind>, text: string) => judgeHere(q, { text, how: 'typed' })?.outcome;
    for (const q of [kind('Who wrote the poem Ozymandias?', 'Percy Bysshe Shelley'), kind('What did the passage of the Civil Rights Act of 1964 outlaw?', 'Discrimination by race, color, religion, sex or national origin'), kind('What did Miller find about how many items people can memorize at once?', 'About seven, plus or minus two'), kind('Who wrote Ozymandias?', 'Percy Bysshe Shelley', '\ntags: [poem]')]) { expect(q.body.kind).toBe('recall'); expect(said(q, 'Shelley')).toBeUndefined(); }
    for (const q of [kind('Recite the first line of Ozymandias', 'I met a traveller from an antique land'), kind('Give the preamble word for word', 'We the People of the United States'), kind('The first line', 'I met a traveller from an antique land', '\nitem_type: recitation'), kind('What comes after the first line?', 'Who said two vast and trunkless legs of stone', '\ntags: [poem]')]) expect(q.body.kind).toBe('recite');
  });
});
