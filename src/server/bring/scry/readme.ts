/** The page somebody reads when they open an export, perhaps years from now and without Scry. */
import { ANSWER, CITE, COVERED, EVENT, HIGHLIGHT, IDEA, LESSON, LINK, MEMORY, MET, PICTURE, PREFS, QUESTION, SAYS, SOURCE, TALK, TOPIC, FILE, type Field } from './shape.ts';

export interface Counts { topics: number; ideas: number; questions: number; answers: number; sources: number; files: number }
const list = (fields: Field[]) => fields.map((f) => `- \`${f.as}\`: ${f.says}`).join('\n'), n = (x: number, one: string, more = one + 's') => `${x.toLocaleString('en-US')} ${x === 1 ? one : more}`;

export const readme = (on: string, c: Counts): string => `# Your library

Everything you have in Scry, as it was on ${on}: ${n(c.topics, 'topic')}, ${n(c.ideas, 'idea')}, ${n(c.questions, 'question')}, ${n(c.answers, 'answer')}.

- \`library.md\`: everything you want to know, as one document. You can edit it and give it back to Scry.
- \`answers.csv\`: every answer you have given, oldest first, for any spreadsheet.
- \`Anki.apkg\`: the same library for Anki. Open it there and it goes on where you are here.
- \`data/\`: all of it, exactly, for programs.
- \`files/\`, \`pictures/\`, \`drawings/\`: what you added, what was drawn for you, and what you drew.

To bring it all back, give Scry this whole file. It comes back as it was, with every answer and every date.

What is not here: what you deleted, your sign-in, your plan and payments, the tokens of your agents, recordings of speech, and the pictures of topics that come with Scry.

## In Anki

Each topic is a deck, its parts are subdecks, and each idea is one note. The way of asking that suits an idea best is its first card, with its due date, its strength and all your reviews. Other ways of asking are there too, suspended, so that your day is no longer in Anki than it was in Scry. Unsuspend the ones you want. Questions that ask you to draw or to point to a map are asked in words.

## The files in data

Each is a list in JSON, one thing a line. Times are in UTC, and \`null\` where something never happened. An ID is a letter that says what it is, and ten more.

### ideas.json

One line has everything about one idea.

${list(IDEA)}

\`memory\` is how strong it is, or \`null\` before the first question:

${list(MEMORY)}

\`links\` to other ideas:

${list(LINK)}

\`questions\`:

${list(QUESTION)}

\`lessons\`:

${list(LESSON)}

\`cites\`, where it comes from:

${list(CITE)}

\`files\` are the IDs of pictures and sounds that belong to it. \`met\` is when you went through its lesson:

${list(MET)}

\`answers\`, oldest first:

${list(ANSWER)}

\`says\` in an answer is what it said about each idea it tested:

${list(SAYS)}

### topics.json

${list(TOPIC)}

### sources.json

${list(SOURCE)}

\`highlights\` are what you marked in it:

${list(HIGHLIGHT)}

### files.json

What is in \`files/\`. \`path\` is where, and \`size\` is in bytes.

${list(FILE)}

### pictures.json

What is in \`pictures/\`: an engraving as \`.png\`, and the same picture as Scry draws it, dot by dot, in light (\`.ink\`) and dark (\`.glow\`). A dot is six bytes: how far across and how far down as 16-bit numbers, low byte first, then how dark and how red.

${list(PICTURE)}

### history.json

Every change to your library.

${list(EVENT)}

### talk.json

What you and Scry have said to each other.

${list(TALK)}

### covered.json

Pictures from Anki with their labels covered, which Scry has not been asked to read.

${list(COVERED)}

### settings.json

${list(PREFS)}
- \`email\`, \`timezone\` and \`joined\`: your account.
- \`reminder\`: when the daily question comes, if you asked for one.
`;
