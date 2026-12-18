# Can you make the answer change?

[Learning systems](../learning-systems.md) · 18 December 2026 · Research and proposed experiments

[Try the three public problems](https://scry.mistystep.io/study/try) · [Read the blind review and learner comparison](../../evals/transfer.md)

**Try this first.** When someone almost understands an idea, let them change one thing that makes their own reasoning succeed or fail. Days later, give them a different situation where the same distinction matters. This tests the part of [Scry's vision](../../intent/vision.md) that a perfect immediate retry leaves unresolved.

## Try it on a real miss

A learner explains that waiting gives you time to forget. The question asked why delayed, cue-only judgments predict later recall so well.

**What the learner should see**

> You explained the wait. The missing piece is what you can see when you make the prediction.
>
> Two people study the same French word pairs. Five minutes later, each predicts which translations they'll recall tomorrow. Whose screen gives them a better test?
>
> A　The English word and its French translation
>
> B　The English word alone

<details>
<summary>After the learner predicts</summary>

> On A you can recognize the word even if you couldn't produce it. On B you have to try to bring it back. Both took five minutes.

If the learner chose A, let them try retrieving one new pair with the translation covered. If they already explained retrieval without the answer, acknowledge that and move on. A wrong grade is also a possible explanation for friction.

</details>

**A different problem a few days later**

> You're designing a birding app. Five minutes after practice, a call plays with the bird's name underneath. People predict which calls they'll identify tomorrow. Change one thing to make those predictions more useful. Why?

<details>
<summary>What would count as evidence?</summary>

Hiding the name and attempting to identify the bird before forecasting demonstrates the distinction. Accept another design that accomplishes the same thing. “Wait longer” alone leaves the label visible. Saying “hide the label” without a reason is weak evidence of the mechanism. This is a test of study design, so no ornithology knowledge is required.

</details>

[Dunlosky and Nelson](https://link.springer.com/article/10.3758/BF03210921) varied cue availability in paired-associate judgments. The delayed advantage was pronounced for cue alone and small or absent with both words visible. The birding case is a proposed application. It has no measured effect in Scry.

## Two projects, two different tests

### Speedrun tests the teaching

In [the falling-pen example](https://github.com/AustinAWay/Speedrun/blob/ca313159998c8ad45f8a2447b9fd4b803bc6e1ee/examples/orbit.vtt), watch the gap between the pen and the floor. Change what the floor does. One visible difference carries the explanation. The [three examples](https://github.com/AustinAWay/Speedrun/blob/ca313159998c8ad45f8a2447b9fd4b803bc6e1ee/docs/pipeline/README.md) use that structure for three different subjects.

In the researched-goal path, the [pipeline](https://github.com/AustinAWay/Speedrun/blob/ca313159998c8ad45f8a2447b9fd4b803bc6e1ee/scripts/pipeline/production/produce.ts#L160-L180) can block production. A [solver](https://github.com/AustinAWay/Speedrun/blob/ca313159998c8ad45f8a2447b9fd4b803bc6e1ee/src/pipeline/goal/depth/transfer.ts) gets a hidden task and the relevant transcripts, without the answer key. It must locate support or identify a missing step. A separate grader evaluates correctness and evidential support. [The code links the test to reviewed scripts](https://github.com/AustinAWay/Speedrun/blob/ca313159998c8ad45f8a2447b9fd4b803bc6e1ee/scripts/pipeline/production/transfer.ts) and rejects copied questions. Supplying an existing course bypasses this test. A model can also bring prior knowledge to a problem.

**Steal the failure mode.** Remove the decisive sentence from a lesson. Give the damaged version to the reviewer. If it still passes by answering from world knowledge, the reviewer has failed. Try this offline before spending a learner's time or paying to render anything.

### Marble tests what the learner can do

[Marble](https://withmarble.com/) describes tailoring future quests to what a child tried and asked, then giving a parent one question to continue the conversation. Its [public Builder](https://withmarble.com/marble-builder/) contains more useful evidence than the pitch.

- [Hidden Cubes](https://github.com/withmarbleapp/os-taxonomy/blob/d0e68328407b5c60a45f1e40bc0ef3a4e601284e/.agents/skills/marble-builder/examples/hidden-cubes/design.md) asks for a prediction before separating the layers. Its [task code](https://github.com/withmarbleapp/os-taxonomy/blob/d0e68328407b5c60a45f1e40bc0ef3a4e601284e/.agents/skills/marble-builder/examples/hidden-cubes/source/tasks.js) treats rotated dimensions as the same problem and distinguishes assisted work. A changed camera angle buys no fresh evidence.
- [Bee Builder](https://github.com/withmarbleapp/os-taxonomy/blob/d0e68328407b5c60a45f1e40bc0ef3a4e601284e/.agents/skills/marble-builder/examples/bee-builder/design.md) teaches with honeycomb and checks perimeter reasoning on a square and rectangle. The learner can no longer win by always picking the hexagon.
- [Moon Visit](https://github.com/withmarbleapp/os-taxonomy/blob/d0e68328407b5c60a45f1e40bc0ef3a4e601284e/.agents/skills/marble-builder/examples/moon-visit/design.md) lets the learner change viewpoint while the underlying sky stays consistent. Its authors explicitly limit what a successful prediction establishes.

**Steal the restraint.** For each check, write down what a lucky guess, a hint or a remembered surface pattern could explain. Preserve alternate valid reasoning. Ask for a specific method only when that method is the learning goal.

## What the graph told us

I checked the [manifest](https://github.com/withmarbleapp/os-taxonomy/blob/d0e68328407b5c60a45f1e40bc0ef3a4e601284e/data/manifest.json) against the two data files at revision `d0e68328`. Both hashes matched. The [README](https://github.com/withmarbleapp/os-taxonomy/blob/d0e68328407b5c60a45f1e40bc0ef3a4e601284e/README.md) lists different totals. The files contain 1,810 concepts, 2,162 hard links and 1,634 soft links. I counted distinct upstream concepts across all paths, excluding the starting concept.

| Starting point | Hard links only | All links |
| --- | ---: | ---: |
| Median over all concepts | 3 | 12 |
| Counting Unit Cubes | 1 | 57 |
| Perimeters of polygons | 4 | 41 |
| The Moon's Orbit | 2 | 9 |
| Number of concepts with at least 20 ancestors | 114 | 719 |

This is a stress test of a hypothetical traversal. It says nothing about how many lessons Marble actually assigns. Even a required relationship says little about which idea **this learner** is missing.

In Atlas, make it easy to explore a rich neighborhood. In Study, test the one likely obstacle and return. A suggested prerequisite needs a reason and an observable way to disprove it. If the learner can already do that step, skip the detour. A high-confidence association can still be optional. [Scry's prerequisite links can grant scheduling credit](../../intent/knowledge-topology.md), so keep tentative and directional suggestions separate from them. Use the existing informational sibling relation only where the link really is symmetric.

<details>
<summary>Reproduce the graph comparison with Python 3.9+ and public JSON</summary>

```python
import graphlib, hashlib, json, statistics, urllib.request

base = "https://raw.githubusercontent.com/withmarbleapp/os-taxonomy/d0e68328407b5c60a45f1e40bc0ef3a4e601284e/data/"
def read(name):
    with urllib.request.urlopen(base + name, timeout=45) as r:
        return r.read()

manifest = json.loads(read("manifest.json"))
def load(key):
    name = key + ".json"
    raw = read(name)
    assert hashlib.sha256(raw).hexdigest() == manifest["files"][name]["sha256"]
    return json.loads(raw)[key]

topics, edges = load("topics"), load("dependencies")
print(len(topics), sum(e["strength"] == "hard" for e in edges), sum(e["strength"] == "soft" for e in edges))
for strengths in ({"hard"}, {"hard", "soft"}):
    graph = {t["id"]: set() for t in topics}
    for e in edges:
        if e["strength"] in strengths:
            graph[e["topicId"]].add(e["prerequisiteId"])
    ancestors = {}
    for k in graphlib.TopologicalSorter(graph).static_order():
        ancestors[k] = graph[k].union(*(ancestors[p] for p in graph[k]))
    sizes = [len(a) for a in ancestors.values()]
    print(statistics.median(sizes), *(len(ancestors[k]) for k in
          ["mt_d7XktBQPxm", "mt_WtcFrxGOgw", "mt_15FduGRf5c"]), sum(n >= 20 for n in sizes))
```

</details>

## Eight experiments for Scry

| Moment | What the learner experiences | What Scry would have to do |
| --- | --- | --- |
| **Queued · start with the payoff** | “I want to read a research paper.” Highlight one claim you wish you could evaluate. Study opens on that claim. | Work backward to one question that would change the next step. Keep a larger [domain plan](../../intent/stories/ramp-up-a-new-domain.md) in reserve. Reaching the goal can retire the plan. |
| **Queued · keep my question alive** | Ask “Could I recognize a bird without being able to name it?” during a lesson. Later, find your exact question waiting beside the relevant Atlas subject. | Save the question on request, link its origin and preserve the interrupted answer. Never turn a passing query into a deck by default. |
| **Learning · make me right** | “You think distance causes summer. Change this planet so that explanation would work.” Explore an untilted planet with a noticeably elliptical orbit, then explain why opposite seasons on Earth are a problem for that theory. | Let the learner rescue their own hypothesis. Check the decisive prediction in a new case. Start with two text cases, grounded in [NASA's explanation](https://spaceplace.nasa.gov/seasons/en/). |
| **Learning · teach the exception** | You correctly predict the result of reading a missing entry in a nil Go map. Now change one line so the program panics. | An assignment to the nil map is a valid example. [The language specification](https://go.dev/ref/spec#Index_expressions) grounds the distinction. Treat writing as an extension if the original question only asked about reading. |
| **Learning · put the question on trial** | A prompt about a More Knowledgeable Other asks for both a definition and attribution. Challenge it once. Preview a split with an explanation of which facts can be known independently. | Reuse [question repair](../../README.md#question-repairs). Ask whether each half could be right while the other is wrong. Keep comparisons where the relationship itself is the target. Verify the attribution before drafting an answer. |
| **Mastering · remove the giveaway** | A familiar networking diagram becomes a voice message describing the same failure. What would you check first? | Change the surface cue while holding difficulty, prerequisite knowledge and target skill steady. A format change alone earns no extra credit. Offer a text equivalent. |
| **Atlas · find an unexpected neighbor** | Open a memory about recognizing words. See one optional connection to identifying birds by ear. Tap it, investigate, then return to the exact position you left. | Give the connection a one-sentence reason. Invite exploration only from an intentional browse. A tap changes neither priority nor mastery. |
| **Return · leave a question for tomorrow** | At the next voluntary visit, pick up an unresolved prediction in your own words. If the subject no longer matters, pause it in place. | Borrow the conversational purpose of Marble's parent note. Reuse an existing slot in Topics. Respect pauses, avoid notification spoilers and measure voluntary returns to the question. |

## What to build first, if the idea survives

**The current baseline is strong.** [Why](../../internal/ai/explain.go) already requests a counterexample. A [specific test](../../internal/app/tutor_test.go) already holds the wait constant for the delayed-judgment example. [Teach me](../../internal/ai/learn.go) requests two checks alongside the lesson. [Quick check](../../internal/app/lesson_check.go) can use the first check, reuse it from cache or fall back to the original prompt. [The ledger](../../internal/app/history_test.go) separates lesson checks from scored recalls. Those paths support useful practice. They cannot by themselves establish that someone independently applied the principle to a genuinely unfamiliar problem later.

On `93bef32c` I ran the [deterministic tutor battery](../../internal/tutor/eval_battery_test.go) and five targeted tests for the delayed contrast, check feedback, lesson history, bridge admission and return. All 19 battery cases and five tests passed. This establishes tested behavior with fixtures. I read both upstream projects' source and examples, without using their paid generation services or observing real learners.

### First, try to disprove the need for new UI

Take the [15 existing explainer cases](../../evals/datasets/explainer.jsonl). For each, have an independent author specify the capability, a plausible shortcut and a fresh task before the teaching is written. Give the teaching writer only the capability and approved sources. Keep future tasks outside lesson context, retrieval, examples and recordings. Check for the same solution disguised by a changed name, order or picture.

Compare today's explanation, a one-variable contrast, and a control with the decisive fact removed. A separate solver sees each lesson in isolation. Have a reviewer locate the support for its answer and flag guesses. Include a no-lesson control to expose prior knowledge. Accept equally sound reasoning, and let the reviewer abstain on an underspecified question. If the current lesson is sufficient, keep it. If the evaluator passes hollow lessons, fix the evaluation first.

### Then, test the teaching with people

- Use a small, consenting pilot with reviewed conceptual problems. Start with the delayed judgment, the seasons and nil-map reads. Keep exact texts, private histories and imported user material outside the pilot. Present one intervention inside the existing lesson. Let the learner move on at any time.
- Randomly assign matched concepts within each learner to the current flow or a short prediction and reveal. Keep related variants together. Match total learner time, including navigation and waiting. Both arms get the same opportunity for a fresh, uncued problem three to seven days later, before hints or another exposure. Track intervening practice and missed follow-ups separately.
- Compare the first independent answer and explanation, scored blind to condition. Report return rates, active minutes and delayed success among those reached, plus successes per assigned concept to expose attrition. Use the same time budget, report uncertainty and avoid interpreting a small pilot as proof. [Butler's delayed transfer experiments](https://pubmed.ncbi.nlm.nih.gov/20804289/) motivate the outcome, not a promised effect size.
- Keep this separate from scored recall, existing schedules, the three learner states and automatic library edits. Track the version of the lesson, prior exposure to the problem family and whether help was used. Scry owns these facts. A model may propose a contrast or flag a weak lesson. Agents can batch proposals for approval. Learners own goals and durable changes.

**Stop** if the new exercise costs more time without better delayed use, increases abandonment or rewards guessing. If text alone wins, ship the smaller lesson. Reserve rich media for cases where a learner action changes what they can observe, subject to the [existing evidence rule](../../intent/stories/earn-a-place-for-study-material.md).
