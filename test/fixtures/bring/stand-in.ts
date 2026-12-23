/** What the stand-in models say when something brought in is looked at: what is under a covered patch, and another way to ask what someone keeps missing. */
type Json = Record<string, unknown>;
type Body = Json & { messages: { role: string; content: unknown }[] };
const FLOWER: [name: string, claim: string][] = [['Petal', 'Petals draw insects with their color and scent.'], ['Stamen', 'The stamen makes the pollen.'], ['Pistil', 'The pistil holds the ovules that become seeds.'], ['Sepal', 'Sepals wrap the bud before it opens.'], ['Stem', 'The stem carries water up from the roots.'], ['Leaf', 'Leaves turn light into sugar.']];
interface Missed { n: number; times_missed: number; asked: { question: string; answer: string }[] }

export function chat(body: Body): unknown {
  const name = ((body.response_format as Json | undefined)?.json_schema as Json | undefined)?.name, last = body.messages.at(-1)!.content, said = Array.isArray(last) ? String((last as Json[]).find((c) => c.type === 'text')?.text ?? '') : String(last);
  if (name === 'patches') {
    const { called, patches } = JSON.parse(said) as { called: string; patches: { n: number }[] };
    return { title: called || 'Parts of a flower', asks: 'What is number {n}?', patches: patches.map(({ n }) => { const [name, claim] = FLOWER[(n - 1) % FLOWER.length]!; return { n, name, also: [], where: `Where is the ${name.toLowerCase()}?`, claim, place: false }; }) };
  }
  if (name === 'again') return { ideas: (JSON.parse(said) as { missed: Missed[] }).missed.map(({ n, asked }) => {
    const { question, answer } = asked[0]!, several = /<br>|, |\n/.test(answer), first = answer.split(/<br>|, |\n/)[0]!.trim();
    return {
      n, hard: several ? 'It asks for several things at once.' : 'Nothing in the question leads to its answer.', hold: several ? 'Learn the first one by itself, and the rest follow in its order.' : 'Say it aloud once with something you can see in front of you.',
      say: { prompt: several ? `Which one comes first? ${question}`.replace(/\?.*$/, '?') : `A friend has forgotten this one. How would you put it for them: ${question.replace(/[?.]$/, '')}?`, answer: first, parts: [{ says: first, core: true }], accept: [] },
      choose: { prompt: `Which belongs with “${question.replace(/[?.]$/, '').slice(0, 60)}”?`, choices: [{ text: first, note: 'The two are always met together.' }, { text: 'Something near it', note: 'It comes from the same page and means something else.' }, { text: 'Its opposite', note: 'Easy to swap, because the two are taught side by side.' }] }, like: 0,
    };
  }) };
  return undefined;
}
