/** Rows of cards: CSV, TSV, a spreadsheet's paste, an Anki text export, or a set copied out of Quizlet. */
import type { Field } from '../../shared/bring.ts';

export interface Table { columns: { name: string; is: Field; values: string[] }[]; rows: string[][]; /** Fields hold HTML (an Anki text export says so). */ html: boolean; /** The first line named the columns. */ heading: boolean; /** How sure we are that these are cards at all, 0 to 1. */ sure: number }

/** The rows of a delimited file. Quotes may hold the delimiter, line breaks and doubled quotes. */
export function split(text: string, by: string, most = Infinity): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', i = 0, quoted = false; const n = text.length, end = () => { row.push(cell); cell = ''; }, line = () => { end(); if (row.some((c) => c.trim())) rows.push(row); row = []; };
  while (i < n && rows.length < most) {
    const c = text[i]!;
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell.trim() && closes(text, i, by)) { quoted = true; cell = ''; } else if (c === by) end(); else if (c === '\n') line(); else if (c !== '\r') cell += c;
    i++;
  }
  if (cell || row.length) line(); return rows;
}
/** A quote opens a quoted cell only if one closes it at the end of a cell. A lone inch mark does not swallow the file. */
function closes(text: string, i: number, by: string): boolean { const far = Math.min(text.length, i + 100_000); for (let k = i + 1; k < far; k++) if (text[k] === '"') { if (text[k + 1] === '"') { k++; continue; } let e = k + 1; while (text[e] === ' ' || text[e] === '\r') e++; return e >= text.length || text[e] === by || text[e] === '\n'; } return false; }

const NAMES: [Field, RegExp][] = [
  ['answer', /^(back|(correct )?answers?|correct|definitions?|meanings?|translations?|a|responses?|solutions?|value|réponse|antwort|respuesta|definición|définition|bedeutung|significado|signification|traduction|traducción|übersetzung|english|englisch|anglais|inglés|ingles|inglese|inglês|意味|訳|答え|意思|释义|答案|翻译|뜻|의미|답|перевод|значение|ответ|определение|المعنى|معنى|ترجمة|جواب)$/i],
  ['question', /^(front|questions?|prompts?|terms?|words?|q|expressions?|phrases?|cues?|cards?|key|vocab(ulary)?|name|sentences?|kanji|hanzi|characters?|frage|pregunta|término|terme|begriff|wort|palabra|mot|漢字|単語|語彙|言葉|問題|单词|词语|단어|문제|질문|слово|термин|вопрос|الكلمة|كلمة|سؤال)$/i],
  ['section', /^(sections?|decks?|chapters?|categor(y|ies)|topics?|units?|lessons?|groups?|subjects?|parts?|modules?)$/i],
  ['tags', /^(tags?|labels?|keywords?)$/i],
  ['note', /^(notes?|extra|hints?|explanations?|comments?|examples?|context|details?|why|mnemonics?|remarks?|pronunciation|reading|romaji|pinyin|ipa|source|part of speech|pos)$/i],
];
const LANGUAGE = /^(spanish|español|espanol|french|français|francais|german|deutsch|italian|italiano|portuguese|português|dutch|nederlands|swedish|svenska|norwegian|norsk|danish|dansk|finnish|suomi|icelandic|polish|polski|czech|čeština|slovak|hungarian|magyar|romanian|bulgarian|greek|latin|latina|russian|русский|ukrainian|українська|turkish|türkçe|arabic|العربية|hebrew|עברית|persian|farsi|hindi|urdu|bengali|tamil|thai|vietnamese|tiếng việt|indonesian|malay|tagalog|swahili|japanese|日本語|chinese|mandarin|cantonese|中文|korean|한국어|irish|gaeilge|welsh|cymraeg|basque|catalan|català|esperanto)$/i;
/** What a column is by its name: all of it, or how it begins, as in "Meaning (short)" and "Spanish word". */
const named = (s: string): Field | null => {
  const t = s.trim().replace(/[_\s]+/g, ' ').replace(/\s*[([].*$/, '').replace(/[:*]$/, ''), is = (x: string) => NAMES.find(([, r]) => r.test(x))?.[0] ?? (LANGUAGE.test(x) ? 'question' : null), words = t.split(' ');
  if (is(t) || words.length > 16) return is(t); const [first, last] = [words[0]!, words.at(-1)!]; if (LANGUAGE.test(first) && words.length === 2) return is(last); return words.length > 1 && /^(of|in|for|text|side|on)$/i.test(words[1]!) ? is(first) : null;
};

/** `heading` settles whether the first line names the columns, when a person has said so. */
export function table(source: string, heading?: boolean): Table | null {
  let text = source.replace(/^\ufeff/, ''), html = false, by = ''; const told = new Map<number, Field>();
  for (let m; (m = /^#([a-z ]+):(.*)(\r?\n|$)/i.exec(text)); text = text.slice(m[0].length)) {                         // how Anki's own text export introduces itself
    const [, key, v] = m as unknown as [string, string, string], k = key.toLowerCase(), value = v.trim().toLowerCase(); if (k === 'separator') by = { tab: '\t', comma: ',', semicolon: ';', pipe: '|', colon: ':', space: ' ' }[value] ?? value; if (k === 'html') html = value === 'true';
    const at = /^(guid|notetype|deck|tags) column$/.exec(k); if (at) told.set(Number(value) - 1, at[1] === 'deck' ? 'section' : at[1] === 'tags' ? 'tags' : 'none');
  }
  by ||= delimiter(text); if (!by) return null;
  let rows = split(text, by); if (by === '\t' && !text.includes('"')) rows = rejoin(rows);
  const width = commonest(rows.map((r) => r.length)); if (width < 2 || !rows.length) return null;
  const even = rows.filter((r) => r.length === width).length / rows.length, first = rows[0]!, names = first.map(named), numbers = !told.size && rows.length > 2 && first.some((c, i) => c.trim() && !/\d/.test(c) && rows.slice(1).every((r) => /^\W*\d/.test(r[i] ?? ''))),
    head = heading ?? (numbers || !told.size && names.some(Boolean) && first.every((c) => c.trim().length <= 80) && names.filter(Boolean).length >= Math.min(2, first.filter((c) => c.trim()).length));
  if (by === ',' && !head && !told.size && rows.filter((r) => r.slice(1).every((c) => /^ \S/.test(c))).length > rows.length / 2) return null;    // sentences have commas too
  if (head) rows = rows.slice(1); const values = (i: number) => rows.slice(0, 400).map((r) => (r[i] ?? '').trim());
  const is: Field[] = Array.from({ length: Math.max(width, first.length) }, (_, i) => told.get(i) ?? (head ? names[i] ?? null : null) ?? 'none' as Field), asks = ['question', 'answer'] as const;
  // Two columns may go by names that mean the same, as "French" and "German" do.
  for (const f of asks) is.map((x, i) => (x === f ? i : -1)).filter((i) => i >= 0).slice(1).forEach((i) => { is[i] = 'none'; });
  // What the header did not settle, the contents do: the first two columns of words are the question and its answer. One that is mostly empty, or holds dates or numbers, is neither when there are others.
  const open = is.map((f, i) => i).filter((i) => is[i] === 'none' && !told.has(i) && worded(values(i))), filled = (i: number) => values(i).filter(Boolean), most = Math.max(0, ...open.map((i) => filled(i).length)), need = asks.filter((f) => !is.includes(f)),
    likely = open.filter((i) => filled(i).length >= most * 0.6 && filled(i).filter((x) => /\p{L}{2}|\p{Lo}/u.test(x) && !DATE.test(x)).length >= filled(i).length * 0.5), from = likely.length >= need.length ? likely : [...open];
  for (const f of need) { const i = from.shift(); if (i !== undefined) { is[i] = f; open.splice(open.indexOf(i), 1); } }
  for (const i of open) is[i] = filled(i).every((x) => TICK.test(x) || DATE.test(x)) ? 'none' : groups(values(i)) ? 'section' : 'note'; const sections = is.map((f, i) => (f === 'section' ? i : -1)).filter((i) => i >= 0); for (const i of sections.slice(1)) is[i] = 'note';
  if (!is.includes('question') || !is.includes('answer')) return null;
  return { rows, html, heading: head, sure: (head || told.size ? 0.5 : 0) + even / 2, columns: is.map((f, i) => ({ name: head ? (first[i] ?? '').trim() : '', is: f, values: values(i).filter(Boolean).slice(0, 3) })) };
}

const commonest = (list: number[]) => { const n = new Map<number, number>(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0; };
/** The mark that cuts nearly every line into the same number of cells, at least two. */
function delimiter(text: string): string {
  const head = text.slice(0, 200_000); let best = '', score = 0;
  for (const d of ['\t', ',', ';', '|']) {
    const rows = split(head, d, 200); if (rows.length > 1 && head.length === 200_000) rows.pop(); const width = commonest(rows.map((r) => r.length)); if (width < 2) continue;
    const even = rows.filter((r) => r.length === width).length / rows.length, s = even * (d === '\t' ? 1.3 : 1) - (d === ',' && rows.some((r) => r.slice(1).some((c) => /^ \w/.test(c))) && !named(rows[0]![0]!) ? 0.35 : 0); if (s > score && even >= 0.6) { score = s; best = d; }
  }
  return best;
}
/** In a set copied from Quizlet a definition may run over several lines. A line with no tab belongs to the one before. */
function rejoin(rows: string[][]): string[][] { const out: string[][] = []; for (const r of rows) if (r.length === 1 && out.length) { const last = out.at(-1)!; last[last.length - 1] += '\n' + r[0]; } else out.push(r); return out; }
const DATE = /^(\d{4}[-/.]\d\d?[-/.]\d\d?|\d\d?[-/.]\d\d?[-/.]\d{2,4}|\d\d? \p{L}{3,9}\.? \d{4}|\p{L}{3,9}\.? \d\d?,? \d{4})([ T].*)?$/u;
const TICK = /^(x|✓|✔|yes|no|y|n|true|false|0|1|done)$/i;
const worded = (v: string[]) => { const full = v.filter(Boolean); return full.length > 0 && full.filter((x) => /\p{L}/u.test(x) || /\d/.test(x)).length >= full.length * 0.5 && !(full.length > 2 && full.every((x, i) => /^\d+[.)]?$/.test(x) && (i === 0 || parseInt(x, 10) === parseInt(full[i - 1]!, 10) + 1))); };
const groups = (v: string[]) => { const full = v.filter(Boolean); return full.length >= 6 && new Set(full).size <= Math.max(1, full.length / 4) && full.every((x) => x.length <= 60); };
