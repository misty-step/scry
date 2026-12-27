# What holds across Scry

1. **Use the same terms everywhere**

   1. **Topic** — Something you want to know: a subject, a text to know by heart, a set, a book. Has a wish (your words), a target and a state.
   2. **Idea** — The smallest thing worth knowing on its own, stated in one sentence (its **claim**). Memory belongs to ideas, never to questions.
   3. **Lesson** — Reference material for an idea: a short text always; drawn steps, something to play with, or a clip where they help.
   4. **Question** — One way of asking about an idea. An idea has several, on five rungs from easy to hard.
   5. **Part** — One short statement a right answer must contain. Core parts are essential.
   6. **Answer** — What you said once, and how it was judged. Never changed, only overruled.
   7. **Outcome** — `right`, `close` or `miss`. Code decides it from the parts.
   8. **Memory** — The state of one idea in your head: how strong, when last asked, when next due.
   9. **Recall** — The chance you could answer right now, 0 to 1.
   10. **Keep** — The recall a topic is held at: lightly 0.80, normally 0.90, must not forget 0.95.
   11. **Solid** — An idea recalled unaided on a later day than the one it was learned on.
   12. **Picture** — An engraving of an idea, made of grains. The share of grains in place is the recall.
   13. **Step** — The next thing Scry puts in front of you: learn an idea, or answer a question.

2. **What never changes**

   1. **You never grade yourself.** Scry judges. You can overrule it in one tap, and that is always honoured.
   2. **Facts, not scores.** No streaks, points, badges, levels, confetti or guilt. Never a count of overdue things.
   3. **Material first.** Nothing is asked before it was taught, unless you said you already know it. Every question comes from a lesson, every lesson says where it comes from.
   4. **An idea at a time.** One question asks one thing.
   5. **Agents are equals.** Anything the interface can do, an agent can do, by the same operation. Agents add directly; there is no approval inbox; everything can be undone.
   6. **Answers stay hidden from agents** until an attempt is made: for whatever is due today, and for whatever `study` has just handed over. An agent quizzing you cannot spoil it.
   7. **Your library is private and yours.** Full export at any time, on any plan. Deletion is real. Models only run at providers that do not collect what they are sent, and wherever that is offered, at ones that keep nothing.
   8. **Nothing expensive runs unasked.** Every model call is metered, capped and visible.
   9. **Failure never dead-ends.** Any input, from one word to a book, ends in something usable or a clear next move.

3. **Keep the controls quiet and let the material speak**

   1. Follow [DESIGN.md](design/DESIGN.md) for layout, language, sound and motion. Use the shared values in `src/web/ui/tokens.css` for both light and dark screens.
   2. In the library the fraction of grains in place tracks recall. While a question waits, its picture stays hidden. A hint never assembles enough to give it away.
   3. Give the verdict once, in words and in shape. Use Right, Close, Not yet or Saved. A topic’s colour never signals a grade.
   4. Keep targets at least 44 px and text contrast at least 4.5:1. Show keyboard focus, announce outcomes and respect reduced motion.
