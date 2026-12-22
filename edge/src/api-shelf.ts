import set1 from "../../internal/starter/sets/01-nato-alphabet.json" with { type: "json" };
import set2 from "../../internal/starter/sets/02-mental-models.json" with { type: "json" };
import set3 from "../../internal/starter/sets/03-kitchen-numbers.json" with { type: "json" };
import set4 from "../../internal/starter/sets/04-world-geography.json" with { type: "json" };
import set5 from "../../internal/starter/sets/05-cognitive-biases.json" with { type: "json" };
import set6 from "../../internal/starter/sets/06-astronomy.json" with { type: "json" };
import set7 from "../../internal/starter/sets/07-human-body.json" with { type: "json" };
import set8 from "../../internal/starter/sets/08-words-worth-owning.json" with { type: "json" };
import set9 from "../../internal/starter/sets/09-personal-finance.json" with { type: "json" };
import set10 from "../../internal/starter/sets/10-logic-and-fallacies.json" with { type: "json" };
import set11 from "../../internal/starter/sets/11-world-history.json" with { type: "json" };
import set12 from "../../internal/starter/sets/12-physics.json" with { type: "json" };
import set13 from "../../internal/starter/sets/13-biology.json" with { type: "json" };
import set14 from "../../internal/starter/sets/14-chemistry.json" with { type: "json" };
import set15 from "../../internal/starter/sets/15-earth-and-climate.json" with { type: "json" };
import set16 from "../../internal/starter/sets/16-mathematics.json" with { type: "json" };
import set17 from "../../internal/starter/sets/17-statistics.json" with { type: "json" };
import set18 from "../../internal/starter/sets/18-computer-science.json" with { type: "json" };
import set19 from "../../internal/starter/sets/19-economics.json" with { type: "json" };
import set20 from "../../internal/starter/sets/20-psychology.json" with { type: "json" };
import set21 from "../../internal/starter/sets/21-philosophy.json" with { type: "json" };
import set22 from "../../internal/starter/sets/22-rhetoric-and-writing.json" with { type: "json" };
import set23 from "../../internal/starter/sets/23-latin-and-greek-roots.json" with { type: "json" };
import set24 from "../../internal/starter/sets/24-american-civics.json" with { type: "json" };
import set25 from "../../internal/starter/sets/25-great-books.json" with { type: "json" };
import set26 from "../../internal/starter/sets/26-art-history.json" with { type: "json" };
import set27 from "../../internal/starter/sets/27-music.json" with { type: "json" };
import set28 from "../../internal/starter/sets/28-world-religions.json" with { type: "json" };
import set29 from "../../internal/starter/sets/29-the-creeds.json" with { type: "json" };
import set30 from "../../internal/starter/sets/30-passages-worth-keeping.json" with { type: "json" };
const shelf: Starter[] = [
  set1,
  set2,
  set3,
  set4,
  set5,
  set6,
  set7,
  set8,
  set9,
  set10,
  set11,
  set12,
  set13,
  set14,
  set15,
  set16,
  set17,
  set18,
  set19,
  set20,
  set21,
  set22,
  set23,
  set24,
  set25,
  set26,
  set27,
  set28,
  set29,
  set30,
];
import { Hono } from "hono";
import type { App } from "./types";
import { stmt, rows, write, missing } from "./api-common.ts";
type Starter = {
  icon: string;
  slug: string;
  title: string;
  description: string;
  ideas: {
    title: string;
    summary: string;
    items?: { q: string; a: string; note?: string }[];
    exact?: { title: string; lines: string[] };
  }[];
};
// The source file splits the alphabet into three runs of letters. A learner
// gets one concept, A to Z.
shelf[0] = {
  ...set1,
  ideas: [
    {
      title: set1.title,
      summary: "The 26 code words for spelling anything aloud, A to Z.",
      items: set1.ideas.flatMap((idea) => idea.items),
    },
  ],
};
shelf.push({
  icon: "scroll",
  slug: "ozymandias",
  title: "Ozymandias",
  description: "Shelley’s sonnet, one line at a time.",
  ideas: set30.ideas.filter((idea) => idea.title === "Ozymandias"),
});
shelf.unshift({
  icon: "scroll",
  slug: "moby-dick-words",
  title: "Moby-Dick words",
  description: "Quoins and unctuous, met where Melville uses them.",
  ideas: [
    {
      title: "Words from Moby-Dick",
      summary: "Vocabulary from Melville’s novel, each in its own scene.",
      items: [
        {
          q: "In Moby-Dick, Ishmael says you may divide the sperm whale’s head “into two quoins.” What is a quoin?",
          a: "A wedge, or wedge-shaped block. In building, a cornerstone.",
          note: "Where: chapter 77, “The Great Heidelburgh Tun.” Melville’s footnote makes it a wedge whose point comes from one side sloping steeply.\nRoot: French coin, “corner, wedge,” from Latin cuneus, “wedge.”\nHook: a quoin is a corner you could wedge in.",
        },
        {
          q: "Squeezing lumps of sperm oil back into liquid, Ishmael calls it “a sweet and unctuous duty.” What does unctuous mean?",
          a: "Oily or greasy. Of a person’s manner, smoothly and excessively flattering.",
          note: "Where: Moby-Dick, chapter 94, “A Squeeze of the Hand.”\nRoot: Latin unguere, “to anoint,” which also gives unguent, an ointment.\nHook: an unctuous flatterer is greasing you with unguent.",
        },
      ],
    },
  ],
});
const count = (set: Starter) =>
  set.ideas.reduce(
    (sum, idea) =>
      sum + (idea.items?.length || 0) + (idea.exact?.lines.length || 0),
    0,
  );
const app = new Hono<App>();
app.get("/starter-sets", async (c) => {
  const origins = new Map(
    (
      await rows(
        c,
        "SELECT origin,id FROM ideas WHERE user_id=? AND parent_id IS NULL AND deleted_at=0 AND origin LIKE 'starter:%'",
      )
    ).map((i) => [i.origin, i.id]),
  );
  return c.json({
    sets: shelf.map((set) => ({
      icon: set.icon,
      idea_id: origins.get("starter:" + set.slug),
      slug: set.slug,
      title: set.title,
      description: set.description,
      cards: count(set),
      conceptual: set.ideas.some((i) => i.items?.length),
      added: origins.has("starter:" + set.slug),
    })),
  });
});

app.post("/starter-sets/:slug", async (c) => {
  const set = shelf.find((s) => s.slug === c.req.param("slug"));
  if (!set) return missing(c);
  // Only the transaction that creates a parent owns the temporary marker.
  // A retry or competing request cannot add another copy of its children.
  const origin = "starter:" + set.slug,
    marker = crypto.randomUUID();
  const ideas = set.ideas.map((idea) => ({
    title: idea.title,
    summary: idea.summary,
  }));
  const cards = set.ideas.flatMap((idea, i) => {
    const lines = idea.exact?.lines || [];
    return [
      ...(idea.items || []).map(({ q, a }) => ({ i, q, a, title: "", n: 0 })),
      ...lines.map((a, j) => ({
        i,
        q:
          idea.title +
          (j
            ? ": what follows “" + lines[j - 1] + "”"
            : ": how does it begin?"),
        a,
        title: idea.title,
        n: j + 1,
      })),
    ];
  });
  const notes = set.ideas.flatMap((idea) =>
    (idea.items || []).filter((x) => x.note),
  );
  const [parent, , , , , result] = await write(c, [
    stmt(
      c,
      `INSERT INTO ideas(user_id,title,summary,origin,created_at)
   SELECT ?1,?2,?3,?4,unixepoch() WHERE NOT EXISTS(
   SELECT 1 FROM ideas WHERE user_id=?1 AND origin=?5 AND parent_id IS NULL AND deleted_at=0)
   RETURNING id`,
      set.title,
      set.description,
      marker,
      origin,
    ),
    stmt(
      c,
      `INSERT INTO ideas(user_id,parent_id,title,summary,origin,position,created_at)
   SELECT p.user_id,p.id,j.value->>'title',j.value->>'summary',p.origin,j.key,unixepoch()
   FROM ideas p,json_each(?3) j WHERE p.user_id=?1 AND p.origin=?2 AND p.parent_id IS NULL`,
      marker,
      JSON.stringify(ideas),
    ),
    stmt(
      c,
      `INSERT INTO items(user_id,idea_id,prompt,answer,exact,text_title,line_no,source,created_at,due_at)
   SELECT d.user_id,d.id,j.value->>'q',j.value->>'a',(j.value->>'n')>0,j.value->>'title',j.value->>'n',?4,unixepoch(),unixepoch()
   FROM json_each(?3) j JOIN ideas d ON d.position=j.value->>'i'
   WHERE d.user_id=?1 AND d.parent_id IS NOT NULL AND d.origin=?2 ORDER BY j.key`,
      marker,
      JSON.stringify(cards),
      "starter · " + set.title,
    ),
    stmt(
      c,
      `INSERT INTO learning_resources(user_id,item_id,kind,title,body,created_at)
   SELECT t.user_id,t.id,'explainer','Remember it',j.value->>'note',unixepoch()
   FROM json_each(?3) j JOIN items t ON t.prompt=j.value->>'q' JOIN ideas d ON d.id=t.idea_id AND d.user_id=t.user_id
   WHERE t.user_id=?1 AND d.origin=?2`,
      marker,
      JSON.stringify(notes),
    ),
    stmt(
      c,
      "UPDATE ideas SET origin=?2 WHERE user_id=?1 AND origin=?3",
      origin,
      marker,
    ),
    stmt(
      c,
      "SELECT id FROM ideas WHERE user_id=? AND origin=? AND parent_id IS NULL AND deleted_at=0",
      origin,
    ),
  ]);
  const added = parent.results.length > 0;
  return c.json(
    {
      added,
      slug: set.slug,
      idea_id: result.results[0].id,
      cards: cards.length,
    },
    added ? 201 : 200,
  );
});
export default app;
