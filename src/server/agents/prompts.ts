/** "Quiz me" and "teach me this", for clients that offer prompts by name. Each brings the skill along, so the model knows how. */
import { skill, URI } from './skill.ts';

interface Prompt { name: string; title: string; description: string; arguments: { name: string; description: string; required: boolean }[]; say(a: Record<string, string>): string }
const ONE_AT_A_TIME = 'One question at a time, in this conversation. Wait for my own answer before you say anything about it.';
export const PROMPTS: Prompt[] = [
  {
    name: 'quiz', title: 'Quiz me', description: 'Go through what Scry wants to ask today, one question at a time.',
    arguments: [{ name: 'topic', description: 'Only this topic. Left out, whatever is due.', required: false }, { name: 'minutes', description: 'How long I have.', required: false }],
    say: ({ topic, minutes }) => `Quiz me with Scry${topic ? `, only on ${topic}` : ''}.${minutes ? ` I have ${minutes} minutes, so stop then.` : ''} ${ONE_AT_A_TIME} Start now with \`study\`${topic ? ' (find the topic’s ID with `search` or `library` first)' : ''}.`,
  },
  {
    name: 'teach', title: 'Teach me this', description: 'Learn something so that it stays: a short lesson, then questions over the coming weeks.',
    arguments: [{ name: 'what', description: 'What I want to know: a word, a question, a subject, a link.', required: true }],
    say: ({ what = '' }) => `I want to learn this and keep it: ${what}\n\nSee what I know already with \`search\` and \`know\`, and build on it. If it is not in Scry yet, add it. Then teach me the first idea, let me react, and ask me about it. ${ONE_AT_A_TIME}`,
  },
];
export const listed = () => PROMPTS.map(({ say: _, ...p }) => p);
export const get = (p: Prompt, a: Record<string, string>) => ({ description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.say(a) } }, { role: 'user', content: { type: 'resource', resource: { uri: URI, mimeType: 'text/markdown', text: skill } } }] });
