/** What depends on the script something is written in: the side it begins on, and how few letters are enough to look for. */
import { plain } from '../../shared/judge';

/** The side a name stands on: that of the words that explain it, so that an Arabic word and its English meaning stay together. Arabic, Hebrew and their kin begin on the right. */
export const sideOf = (says: string) => ({ textAlign: /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufefc]/u.test(says) ? 'right' : 'left' }) as const;

/** Thai, Lao, Burmese, Japanese, Chinese and Korean: one letter says a lot, and a word may begin anywhere. */
const DENSE = /[\u0e00-\u0eff\u1000-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af]/;
/** Everything someone is looking for, each with a space before it where a word has to begin with it. Nothing until there is enough to go by. */
export const wanted = (text: string): string[] => { const words = plain(text).split(' ').filter(Boolean); return words.join(' ').length < (DENSE.test(text) ? 1 : 2) ? [] : words.map((w) => (DENSE.test(w) ? w : ` ${w}`)); };
/** A name as it is looked through, and whether it is what someone is looking for. */
export const nameFor = (title: string) => ` ${plain(title)}`;
export const fits = (name: string, looking: string[]) => looking.length > 0 && looking.every((w) => name.includes(w));
