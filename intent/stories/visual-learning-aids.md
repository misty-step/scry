---
surface: https://scry.mistystep.io/study
covers: [intent/overview.md, internal/ai, internal/app, internal/store, internal/web]
checks:
  - test: go test -count=1 ./...
---
# Visual learning aids and quiz items

## Journey

As a learner or AI card author, I generate a conceptual diagram, visual mnemonic or labeled reference illustration and attach it as supplemental study material. I create a visual quiz card, answer from its unlabeled image in Study, and see the matching annotated or labeled image when the answer is revealed.

## Contracts

- **Generation.** Authors use `overmind imagegen` with Nano Banana 3 (`google/gemini-nano-banana-3`). The workflow supports layered images and targeted revisions with `--edit`. The budget estimate is $0.03–$0.04 per 1K-resolution image.
- **Visual recall.** A visual quiz tests one independently gradable concept through visual recognition, diagram identification or recall of a missing label. The front shows only the unlabeled prompt visual and spoiler-safe text. Pixels, alt text, captions, filenames, metadata, markup and pre-answer API payloads give away zero answers. Scry withholds the annotated or labeled asset, including its URL and any preload, until the existing answer reveal rules permit it. Visual quizzes follow the [recall rules](use-recall-modalities.md) and the [native agent API’s learner isolation and plan rules](operate-scry-through-native-agent-api.md).
- **Storage and delivery.** Scry stores assets in R2 and serves them through its learner-authorized same-origin media proxy. A strict content security policy limits image loads to the Scry origin, with zero third-party hotlinks. Images preserve their aspect ratio and fit the content column at 390 px and 1440 px. Every image has meaningful accessible `alt` text. On the front, it describes the visible cues without naming the answer. On reveal, it conveys the relevant labels or annotations.
- **Spend and presentation.** Scry tracks estimated and settled generation and edit spend against D-187 budget caps and reserves budget before dispatch. Requests that would exceed a cap do not reach the provider. A content-addressed cache keys the complete request, including the model, prompt, output settings and any source image or layer inputs. Identical authorized requests share one in-flight job or a stored result across retries and concurrent submissions, with no second provider charge. Visuals serve a teaching or recall purpose, with no decorative clutter or gamification.

### Verification

In headed Chrome at 390×844 and 1440×900, in light and dark, generate and edit a supplemental aid, create a visual quiz, open its prompt, and reveal its answer. Check `naturalWidth > 0` for every expected image, 0 px horizontal overflow on mobile, meaningful accessible alt text, same-origin image requests and no CSP violations. Inspect the front’s markup, accessibility tree and network responses for zero answer leaks and confirm the reveal asset is unavailable before reveal. A cold multimodal vision critic examines the prompt and reveal captures independently of the author and confirms that the front gives usable cues without disclosing the answer, the reveal labels the same visual correctly, and the framing adds no clutter.

Submit identical requests concurrently, then retry after the result is stored. Verify one provider call and one settled charge across all submissions. Exercise a request that would exceed a D-187 cap and verify zero provider calls and zero additional spend.
