import { z } from 'zod';

// The same checks run before sending and before storage. They supplement human
// review. Reject the entire batch without repeating suspect values or field names.
function studioText(value: string) {
  const s = value.normalize('NFKC');
  const excluded = /r90|brandt/i.test(s.replace(/[^a-z0-9]/gi, ''));
  const address = /[\p{Cc}\p{Cf}]|:\/\/|\S+@\S+/u.test(s);
  const credential = /-----BEGIN|\bbearer\s|(?:api[ _-]?key|password|passwd|secret|token|authorization|cookie|credential)[\w-]*["']?\s*[:=]|(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|scry_|AKIA|ASIA|AIza|rk_live_)[\w-]{6,}/i.test(s);
  const opaque = /[a-z0-9_+/=]{32,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i.test(s);
  return !(excluded || address || credential || opaque);
}
export const prose = (max: number) => z.string().trim().min(1).max(max).refine(studioText, 'Use only reviewed studio prose without confidential material.');
const key = prose(64).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
export const source = prose(180).regex(/^(Overmind|Scry|Marmalade|Manaburn) (seq [1-9]\d*|job-[a-z0-9]+|ref-[a-z0-9-]+|[a-f0-9]{7,12})\b/).describe('Studio record, job, reference or short revision and locator');
const strict = <S extends z.ZodRawShape>(shape: S) => z.strictObject(shape, { error: 'Use only the documented fields.' });
const card = strict({
  key: key.describe('Permanent concept key across topics and weeks'),
  title: prose(80), claim: prose(400),
  source,
  example: prose(600), counterfactual: prose(400),
  prompt: prose(400), answer: prose(240),
  framing: strict({ before: prose(240), after: prose(300) }).optional(),
}).refine(c => c.example !== c.counterfactual && c.prompt !== c.answer && (!c.framing || c.framing.before !== c.framing.after), 'Give distinct examples, questions and rewrites.');

export const Curriculum = strict({
  sunday: z.iso.date().refine(day => new Date(day).getUTCDay() === 0, 'Choose a Sunday.'),
  topics: z.array(strict({
    key, title: prose(80), cards: z.array(card).min(1).max(20),
  })).min(1).max(6),
}).superRefine(({ topics }, ctx) => {
  const cards = topics.flatMap(t => t.cards);
  if (cards.length > 20) ctx.addIssue({ code: 'custom', message: 'Send at most 20 cards per sync.' });
  for (const rows of [topics, cards]) {
    if (new Set(rows.map(r => r.key)).size !== rows.length) ctx.addIssue({ code: 'custom', message: 'Give each topic and each card a unique key.' });
  }
});
export type Curriculum = z.infer<typeof Curriculum>;
