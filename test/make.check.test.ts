import { describe, expect, test } from 'vitest';
import type { Body, Part } from '../src/shared/types.ts';
import { scale } from '../src/server/make/ask.ts';
import { doubtsAbout, inMiddle, same, type Checked } from '../src/server/make/check.ts';

const recall: Body = { kind: 'recall', accept: [], long: false };
const core = (says: string): Part => ({ says, core: true });
const about = (q: Partial<Checked> & { prompt: string }) => doubtsAbout({ answer: 'Children pick their own work', parts: [core('Children choose what they work on')], rung: 4, body: recall, ...q });
const pick = (texts: string[], notes: string[] = [], prompt = 'What makes a clear sky blue at noon?') => about({ prompt, answer: texts[0]!, rung: 1, body: { kind: 'choose', right: 0, options: texts.map((text, i) => ({ text, note: notes[i] ?? 'It is something else.' })) } });

describe('what the code says about a question', () => {
  test.each<[string, Partial<Checked> & { prompt: string }, RegExp]>([
    ['the pretesting case', { prompt: "What is the pretesting effect, and why does it work even when the learner's initial guess is wrong?" }, /two things/],
    ['two question marks', { prompt: 'What is a cell? How does it divide?' }, /two things/],
    ['two questions in Spanish', { prompt: '¿Qué es la fotosíntesis y por qué necesita luz?' }, /two things/],
    ['two questions in German', { prompt: 'Was ist ein Kernkraftwerk und wie funktioniert es?' }, /two things/],
    ['leaning on the text', { prompt: 'What does the passage say makes children concentrate?' }, /leans on the lesson/],
    ['according to the article', { prompt: 'According to the article, what makes children concentrate?' }, /leans on the lesson/],
    ['yes or no', { prompt: 'Is thunder caused by lightning?', answer: 'Yes' }, /yes or no/],
    ['yes or no after a scene', { prompt: 'You see a flash. Can you tell how far away it was?' }, /yes or no/],
    ['the answer in the question', { prompt: 'What does the Montessori method call the directress, who guides the children?', answer: 'The directress', rung: 3 }, /is in the question/],
    ['a small number that is given away', { prompt: 'How long is the three-hour stretch of work each morning?', answer: 'Three hours', rung: 3 }, /is in the question/],
    ['the answer in another ending', { prompt: 'Air scatters short waves most. What is this called?', answer: 'Scattering', rung: 3 }, /is in the question/],
    ['a first letter', { prompt: 'Which word starting with “d” names the adult in the room?', answer: 'Director', rung: 2 }, /first letter/],
    ['a second question hung on the first', { prompt: 'What colour does the Sun look from the Moon, and therefore has it reddened?', answer: 'White' }, /two things/],
    ['a reason asked for as well', { prompt: 'A greenhouse has run out of carbon dioxide. What happens to the plants, and for what underlying reason?' }, /two things/],
    ['its answer as one of two', { prompt: 'Which is usually harder for a programmer: writing new code or understanding code someone else wrote?', answer: 'Understanding someone else’s code' }, /in the question.*choice of three/],
    ['its answer as one of two, in fewer words', { prompt: 'In a cliff, a sheet of hardened magma cuts across flat bands of ash. Which formed first, the sheet or the bands?', answer: 'The bands of ash', rung: 5 }, /in the question/],
    ['its answer as one of two in a scene', { prompt: 'A firm can either rebuild its app from nothing or replace one module at a time. A fast rival has just appeared. Which should it pick?', answer: 'Replace one module at a time', rung: 5 }, /in the question/],
    ['a long answer on a low rung', { prompt: 'What is a prepared environment?', answer: 'A room where everything has a place and a purpose and a child can reach, use and put back whatever they choose', rung: 3 }, /too long/],
    ['no core part', { prompt: 'Why do children repeat the same work?', parts: [{ says: 'They are building a skill', core: false }] }, /No part is marked/],
    ['too much at once', { prompt: 'Why do children repeat the same work?', parts: ['one thing', 'two things', 'three things', 'four things'].map(core) }, /more than three/],
    ['a short sequence', { prompt: 'Put these in order.', body: { kind: 'order', items: ['Flash', 'Bang'] } }, /three steps/],
    ['a sequence that says its order', { prompt: 'Put these in order.', body: { kind: 'order', items: ['First, the ice collides', 'Charge separates', 'A spark jumps'] } }, /where it goes/],
    ['a value off its scale', { prompt: 'How hot is lightning?', body: { kind: 'estimate', value: 30_000, unit: '°C', low: 0, high: 20_000, within: 1000, scale: 'linear' } }, /not inside its scale/],
    ['a log scale from zero', { prompt: 'How hot is lightning?', body: { kind: 'estimate', value: 30_000, unit: '°C', low: 0, high: 90_000, within: 1000, scale: 'log' } }, /log scale/],
    ['any guess will do', { prompt: 'How long is a marathon?', body: { kind: 'estimate', value: 42, unit: 'km', low: 0, high: 100, within: 30, scale: 'linear' } }, /any guess/],
    ['a place off the map', { prompt: 'Where is Paris?', body: { kind: 'place', on: 'world', at: [48.9, 202], within: 300, name: 'Paris', shape: '' } }, /not on the map/],
    ['a spelling that does not add up', { prompt: 'Spell CAB.', body: { kind: 'spell', word: 'CAB', units: [{ unit: 'C', says: 'Charlie', idea: 'i_1' }, { unit: 'B', says: 'Bravo', idea: 'i_2' }] } }, /do not spell/],
  ])('%s', (_, q, want) => { expect(about(q).join(' ')).toMatch(want); });

  test('choices: the longest, the most detailed, overlapping, catch-alls and verdicts', () => {
    expect(pick(['Air molecules scatter short blue waves far more than long red ones', 'It mirrors the sea', 'Air is dyed blue']).join()).toMatch(/longest/);
    expect(pick(['Blue light, which has short waves, scatters', 'Air itself has a natural blue tint', 'Oceans mirror up onto the air above']).join()).toMatch(/most detailed/);
    expect(pick(['Blue light', 'Blue light from the sea', 'Red light']).join()).toMatch(/overlap/);
    expect(pick(['Scattered light', 'Tinted air', 'None of the above']).join()).toMatch(/test-taking/);
    expect(pick(['Scattered light', 'Tinted gases', 'Mirrored seas'], ['Right: air scatters it.', 'Air has no tint.', 'It is blue inland too.']).join()).toMatch(/verdict/);
    expect(pick(['Light scattering', 'Tinted gases', 'Mirrored seas'], [], 'What does scattering of light in air do to the sky?').join()).toMatch(/only the right choice has/);
  });

  test.each<[string, Partial<Checked> & { prompt: string }]>([
    ['a plain question', { prompt: 'Why does a Montessori classroom keep only one of each material?', answer: 'So children learn to wait and take turns' }],
    ['a thing that shares its name with a lesson', { prompt: 'Where does most of the material in a dried log come from?', answer: 'The air' }],
    ['words joined by and', { prompt: 'How do plants and animals differ in how they get energy?' }],
    ['one verb, two askers', { prompt: 'What decides when and how long a cat sleeps?' }],
    ['a scene that names things', { prompt: 'A star rises at dusk and is highest at midnight. When should an astronomer photograph it to look through the least air?', answer: 'At midnight', rung: 5 }],
    ['one of the things named', { prompt: 'You hear one bolt after three seconds and a second bolt after nine. Which bolt was farther away?', answer: 'The second bolt', rung: 5 }],
    ['an “or” that offers nothing', { prompt: 'What do bees gather in spring or summer to make honey?', answer: 'Nectar', rung: 3 }],
    ['a term whose class is in the question', { prompt: 'What is the name for the scattering of light by particles far smaller than its wavelength?', answer: 'Rayleigh scattering', rung: 3 }],
    ['a person cited by name', { prompt: 'According to Kahneman, which system answers first when you see 2 + 2?', answer: 'System 1', rung: 3 }],
    ['one of the people named', { prompt: 'When a child makes a mistake with a wooden puzzle, who should be the first to spot it?', answer: 'The child', rung: 3 }],
    ['a number whose unit is in the question', { prompt: 'About how many years of age does one Montessori class span?', answer: 'About three years', rung: 3 }],
    ['a number with its scale', { prompt: 'How far does sound travel in three seconds?', answer: '1 km', rung: 3, body: { kind: 'estimate', value: 1, unit: 'km', low: 0, high: 6, within: 0.3, scale: 'linear' } }],
    ['a passage, when that is what the idea is about', { prompt: 'What does reading the passage a second time mostly improve?', answer: 'How familiar it feels' }],
    ['another script', { prompt: '月曜日はスペイン語で何と言いますか？', answer: 'lunes', rung: 3, parts: [core('lunes')] }],
  ])('nothing to say about %s', (_, q) => { expect(doubtsAbout({ answer: 'Children pick their own work', parts: [core('Children choose what they work on')], rung: 4, body: recall, ...q }, /passage/.test(q.prompt) ? { title: 'Reading a Passage Twice', claim: 'Reading a passage again makes it familiar, not remembered.', text: '' } : undefined)).toEqual([]); });
  test('an answer that lies where the handle of its scale waits', () => {
    const on = (value: number, low: number, high: number, within: number, more = {}) => about({ prompt: 'How far does sound travel in three seconds?', answer: `${value} km`, rung: 3, body: { kind: 'estimate', value, unit: 'km', low, high, within, scale: 'linear', ...more } }).join();
    expect(on(5, 0, 10, 1)).toMatch(/middle of its scale/); expect(on(4, 0, 10, 0.5)).toBe(''); expect(on(1000, 1, 1e6, 200, { scale: 'log' })).toMatch(/middle of its scale/); expect(on(1000, 10, 1e6, 200, { scale: 'log' })).toBe(''); expect(on(50, 0, 100, 5, { unit: '%' })).toBe('');
    // Scry's own scales never put it there.
    for (let n = 0; n < 400; n++) { const b = scale(1 + n * 7, n % 3 ? 'km' : 'years', n % 5 ? 0 : (1 + n * 7) * 0.25, `s${n}`, 2026); expect(inMiddle(b), JSON.stringify(b)).toBe(false); }
  });
  test('a term the lesson never gave cannot be asked for; the same thought in other words can', () => {
    const lesson = { title: 'Long work periods', claim: 'Montessori classrooms set aside three hours of unbroken work.', text: 'Restlessness partway through often passes, and focused work follows. The blue is thrown aside along the way.' }, ask = (answer: string, accept: string[] = [], rung = 2) => doubtsAbout({ prompt: 'What did she call that spell?', answer, parts: [core(answer)], rung, body: { kind: 'recall', accept, long: false } }, lesson).join();
    expect(ask('False fatigue')).toMatch(/never taught/); expect(ask('Photolysis', ['spell of tiredness'])).toMatch(/never taught/); expect(ask('Restlessness')).toBe(''); expect(ask('A restless spell', [], 3)).toBe(''); expect(ask('Unrest', ['restlessness'])).toBe(''); expect(ask('It is scattered away')).toBe(''); expect(ask('False fatigue', [], 5)).toBe(''); expect(ask('月曜日')).toBe('');
  });
  test('nothing to say about fair choices', () => { expect(pick(['Air scatters blue light most', 'Air is faintly dyed blue', 'Air mirrors the blue sea'])).toEqual([]); });
});

describe('two questions are the same', () => {
  const box = { prompt: 'A grower seals a healthy plant in a brightly lit glass box and removes all the carbon dioxide from the air inside. What happens to its sugar production?', answer: 'It nearly stops' };
  test('when they describe the same scene in other words', () => expect(same(box, { prompt: 'A plant in a sealed glass box gets bright light, but all the carbon dioxide is removed from the air inside. What happens to its production of sugar?', answer: 'It stops' })).toBe(true));
  test('when half the words and the whole answer agree', () => expect(same({ prompt: 'Which gas from the air do plants use to make sugar?', answer: 'Carbon dioxide' }, { prompt: 'Which gas supplies the carbon for the sugar that plants make?', answer: 'Carbon dioxide' })).toBe(true));
  test('not when they only share a subject', () => {
    expect(same(box, { prompt: 'Which two colors of light does chlorophyll absorb most strongly?', answer: 'Red and blue' })).toBe(false);
    expect(same({ prompt: 'What is the NATO word for M?', answer: 'Mike' }, { prompt: 'What is the NATO word for N?', answer: 'November' })).toBe(false);
  });
});
