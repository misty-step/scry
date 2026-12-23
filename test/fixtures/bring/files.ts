/** Invented notes in the shapes people keep them. */
import { zipSync } from 'fflate';
import { png } from './anki.ts';

const text = (s: string) => new TextEncoder().encode(s);
export const zip = (files: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries(files).map(([n, v]) => [n, typeof v === 'string' ? text(v) : v])));

export const csv = 'Term,Definition,Chapter\n"Mitosis","Cell division that makes two identical cells",Cells\nMeiosis,"Division that makes ""gametes"", four of them",Cells\nOsmosis,"Water moving across a membrane,\ntowards more salt",Transport\n,missing question,Transport\n';
export const quizlet = 'photosynthesis\tHow plants turn light into sugar\nstomata\tPores in a leaf\nthat let gas in and out\nchlorophyll\tThe green pigment\n';
export const notes = `---
tags: [biology]
---
# Cell notes

Some words about **cells** that are only prose. See [the page](https://example.org).

## Energy
Q: What does a *mitochondrion* make?
A: Most of the cell's ATP.

Q: Name the stages of respiration
A:
- Glycolysis
- Krebs cycle
- Electron transport

## Terms
ribosome :: builds proteins from mRNA
status:: draft
- nucleus::: holds the DNA
std::vector is a container

The ==Golgi apparatus== packs proteins and ==lysosomes== take waste apart.

![[cell.png]] What is this?
?
A drawing of a cell.

\`\`\`
code :: not a card
\`\`\`
`;
const essay = Array.from({ length: 6 }, (_, i) => `The lantern keepers of the invented town of Marrow Bay wrote down the height of every tide for ${i + 40} years, because the harbour wall had been built from a guess. When the great storm came they knew to the inch where the water would stop, and nobody who had read the book was drowned.`).join('\n\n');
export const vault = () => zip({
  'Marrow Bay/Cells/cell-notes.md': notes, 'Marrow Bay/Cells/img/cell.png': png, 'Marrow Bay/Cells/more.md': 'enzyme :: a protein that speeds up a reaction\n',
  'Marrow Bay/History/tides.md': `# The tide book\n\n${essay}\n`, 'Marrow Bay/History/dates.csv': 'year,event\n1702,The wall is built\n1741,The great storm\n', 'Marrow Bay/.obsidian/app.json': '{}', 'Marrow Bay/plan.pages': new Uint8Array([1, 2, 3, 0]),
});

const file = (head: string, body: string) => `---\n${head}\n---\n${body}`;
/** A deck kept as one file a question. */
export const deck = (): Record<string, string> => ({
  'deck/psychology/pretest-1.md': file('id: pre-1\nconcept: pretesting-effect\nitem_type: multiple_choice\nprompt: "Which best describes the pretesting effect?"\nchoices:\n  - Guessing before learning helps later recall\n  - Testing after learning helps recall\n  - Reading twice helps recall\n  - Tests reduce learning\ncorrect_choice: 0\ntags: [learning]\nsource_notes: ["notes/Make It Stay.md"]\nprogression_group: pretest\nstage_order: 1', '# Pretesting\n\n## Explanation\nA wrong guess wakes up what you know. The answer then has somewhere to go.\n\n## Connections\n- [[testing-effect]] works after learning\n'),
  'deck/psychology/pretest-2.md': file('id: pre-2\nconcept: pretesting-effect\nitem_type: free_response\nprompt: >\n  Why does a wrong guess\n  before learning help?\nrubric:\n  criteria:\n    - It activates related knowledge\n    - It makes the answer more noticeable\n    - Feedback must follow\nprogression_group: pretest\nstage_order: 2\nrequires: [test-1]', '# Pretesting\n\n## Explanation\nA wrong guess wakes up what you know. The answer then has somewhere to go.\n'),
  'deck/psychology/test.md': file('id: test-1\nconcept: testing-effect\nitem_type: exact\nprompt: What is the testing effect?\naccepted_answers:\n  - Retrieving something from memory strengthens it more than reading it again\nsupersedes: test-0\nrequires: pre-1', '# The testing effect\n\n## Explanation\nRetrieval is practice, not just a measurement.\n'),
  'deck/psychology/test-old.md': file('id: test-0\nconcept: testing-effect\nitem_type: exact\nprompt: Testing effect?\naccepted_answers: [retrieval practice]', '# Old\n'),
  'deck/oath/1.md': file('id: oath-1\nconcept: The lantern oath\nitem_type: recitation\nprompt: Recite the first line\naccepted_answers:\n  - I carry the light for those behind me,\nprogression_group: lantern-oath\nstage_order: 1', '# Lantern oath\n'),
  'deck/oath/2.md': file('id: oath-2\nconcept: The lantern oath\nitem_type: recitation\nprompt: Recite all of it\naccepted_answers:\n  - |\n    I carry the light for those behind me,\n    I mind the road for those ahead,\n    I keep the oil for the longest night,\n    And leave the door unlatched for bread.\nprogression_group: lantern-oath\nstage_order: 2', '# Lantern oath\n'),
  'deck/capital.md': file("id: cap\nconcept: canberra\nitem_type: exact\nprompt: 'Capital of Australia'\naccepted_answers: [\"Canberra\", \"Canberra, ACT\"]", '# Canberra\n'),
});
