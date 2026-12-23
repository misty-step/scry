import { plain } from '../../shared/judge';
import type { Question, Reply } from '../../shared/types';

const count = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const many = (n: number, one: string) => `${count[n] ?? n} ${one}${n === 1 ? '' : 's'}`, sentence = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** A true, small push that needs no connection. Never the answer. */
export function hintHere(q: Question): string {
  const { body, answer, parts } = q;
  switch (body.kind) {
    case 'order': return `It begins with “${body.items[0]}”.`;
    case 'recite': { const next = body.line.split(/\s+/)[0]!; return `It begins “${next} …”`; }
    case 'spell': return `The first word is “${body.units[0]!.says}”.`;
    case 'estimate': { const mid = body.scale === 'log' ? Math.sqrt(Math.max(body.low, 1e-9) * body.high) : (body.low + body.high) / 2; return body.value >= mid ? 'It is in the upper half of the scale.' : 'It is in the lower half of the scale.'; }
    case 'place': return body.on !== 'world' ? `It is in the ${body.at[1] < 0.5 ? 'upper' : 'lower'} half.` : `It is ${Math.abs(body.at[1]) < 12 ? 'close to' : body.at[1] > 0 ? 'north of' : 'south of'} the equator.`;
    case 'choose': { const wrong = body.options.findIndex((_, i) => i !== body.right); return `It is not “${body.options[wrong]!.text}”.`; }
    case 'draw': return parts.length > 1 ? `There are ${many(parts.length, 'thing')} to show.` : 'Draw the whole of it first, then what matters.';
    case 'recall': { const words = plain(answer).split(' ').filter(Boolean); return words.length <= 4 ? `${sentence(many(words.length, 'word'))}, beginning with ${answer.replace(/^(a|an|the) /i, '').trim()[0]!.toUpperCase()}.` : parts.length > 1 ? `There are ${many(parts.length, 'part')} to it.` : 'Say what happens first, then why.'; }
  }
}
