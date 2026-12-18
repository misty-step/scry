# Learning systems worth revisiting

**What could a learner do tomorrow that they couldn't do today?** Use that question to study one teaching move at a time. Compare it with [what Scry already does](../intent/vision.md) and keep the smallest change worth testing.

[First investigation · Speedrun and Marble](research/2026-12-18-speedrun-marble.md) · [Review history](#review-history) · [How to refresh](#how-to-refresh)

## Watch closely

The first two came directly from the founder. The other entries are research leads, including systems already referenced by Scry or Winding Way. Inclusion records interest, not an endorsement of effectiveness.

| System and primary source | What to examine | Question for Scry | Last read |
| --- | --- | --- | --- |
| [Speedrun / LAE](https://github.com/AustinAWay/Speedrun) · [transfer check](https://github.com/AustinAWay/Speedrun/blob/main/src/pipeline/goal/depth/transfer.ts) | A separate solver faces a problem hidden from the lesson writer and must cite the teaching it used. | If we remove the sentence that matters, does the reviewer notice? | 2026-12-18 |
| [Marble](https://withmarble.com/) · [Builder](https://withmarble.com/marble-builder/) · [data](https://github.com/withmarbleapp/os-taxonomy/blob/main/data/manifest.json) | A child makes something, predicts, gets help, then tries a changed case. The curriculum distinguishes required and helpful links. | Can a learner fix one thing, see its effect and resume their original task? | 2026-12-18 |

## Comparisons

| System and primary source | A move to try or investigate | Where it could go wrong | Last read |
| --- | --- | --- | --- |
| [Anki](https://docs.ankiweb.net/manual/leeches) | Examine what happens after repeated lapses. Try reviewing the most time-consuming question for ambiguity. | A high lapse count alone cannot tell us whether the problem is wording, interest or knowledge. | 2026-12-18 |
| [Quantum Country](https://quantum.country/qcvc) | Watch the transition from reading to retrieval. Return a miss to the paragraph that made the idea click. | Showing the paragraph before recall supplies the answer. | 2026-12-18 |
| [Marble Index](https://marbleindex.org/) | Make the reasons behind a judgment inspectable. Compare two explanations of one miss. | A single score hides a tradeoff between speed and understanding. | 2026-12-18 |

## Shared with Winding Way

[Winding Way](https://windingway.mistystep.io/) helps families choose resources. Its [guide](https://windingway.mistystep.io/guide.json) owns the public descriptions, age and access details, caveats and provider review dates. Match on `resources[].id`. Scry owns the experiments below. The links go to primary material and may differ from a family's starting page. The last column dates this research only.

| Source | Winding Way ID | A specific comparison to run | Last read |
| --- | --- | --- | --- |
| [Math Academy](https://www.mathacademy.com/how-our-ai-works) | `math-academy` | Which one diagnostic could spare a learner an entire prerequisite branch? Track erroneous skips as well as minutes saved. | 2026-12-18 |
| [PhET](https://phet.colorado.edu/en/simulations/build-a-nucleus) | `build-a-nucleus` | Ask for a prediction before changing one particle. Can a static pair teach as much as a control? | 2026-12-18 |
| [Ableton Learning Music](https://learningmusic.ableton.com/make-beats/make-beats.html) | `ableton-learning-music` | Move one note and hear the difference. What is the smallest meaningful edit a Scry learner could make? | 2026-12-18 |
| [Digital Inquiry Group](https://www.inquirygroup.org/history-lessons/boston-massacre) | `digital-inquiry-group-boston-massacre` | Compare two depictions of one event. Which claim depends on who made the picture? | 2026-12-18 |
| [Lean Natural Number Game](https://leanprover-community.github.io/learn.html) | `lean-natural-number-game` | After a proof works, explain the crucial step in ordinary language. Does the next problem still require a hint? | 2026-12-18 |
| [Mentava](https://www.mentava.com/readiness-check) | `mentava` | Can a readiness question put someone at the right starting point without a lengthy intake? | 2026-12-18 |
| [Synthesis Tutor](https://www.synthesis.com/tutor) | `synthesis-tutor` | Change the representation after a miss. Can the learner solve the original problem unaided? | 2026-12-18 |
| [Khanmigo](https://www.khanmigo.ai/parents) | `khanmigo` | Compare the smallest helpful hint with giving a worked example. Check what survives after help disappears. | 2026-12-18 |

## How to refresh

On the first Friday of each month, revisit the two watched projects and the two oldest comparisons, including the shared rows. Break ties by taking a pair with a common question that has gone longest without a deeper look. Bring forward explicit new favorites as they come up. Start with Math Academy and PhET on the question of when to skip a prerequisite.

1. Read original materials. Check releases or source changes since the last read. Follow a real example through to its feedback. Name the limit of the evidence, especially when a demo, paid product or repository disagree. Advance a date only for a successful substantive review. Leave a failed source dated as before and record the blocker.
2. Compare the [live guide](https://windingway.mistystep.io/guide.json) with the shared IDs. Check additions for one promising lead. A missing ID calls for investigation. Winding Way already runs a [weekly provider check](https://github.com/misty-step/winding-way/blob/main/.github/workflows/source-review.yml). Route meaningful family-facing changes as suggestions in the review. Leave publication and provider dates with that project.
3. Try the strongest move on a concrete Scry question, alongside the existing experience. Record what it would replace, what could get worse and what would change the decision. Use public or synthetic examples. Keep private libraries and paid services out of this review.
4. Add one dated line below with links, the strongest change or an explicit no-change finding, and a decision to **try**, **watch** or **drop**. Link a longer note only when it earns the space. Keep prior decisions visible. Move dormant entries to an archive with a reason and a trigger for reopening.

## Review history

- **2026-12-18** · [Speedrun and Marble](research/2026-12-18-speedrun-marble.md) · **Try** an independent, delayed application of a single distinction. **Watch** whether learner-chosen questions lead to voluntary returns. **Drop** bulk prerequisite imports and video generation from the first experiment. Verified the eight IDs above against the [Winding Way snapshot](https://github.com/misty-step/winding-way/blob/0c806baccf036fa03a7e44870df4ed45a38be092/data/resources.json) and live guide. Marble is a candidate for a separate family resource review. Speedrun is primarily an authoring reference.
