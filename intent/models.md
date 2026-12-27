# Which model does what

1. **Choose each model by measurement**

   Scry chose these models by measurement on 22 December 2026.

   1. Name models in code only in `src/server/models/routes.ts`. Check each task against the measured choices below.
   2. Keep the evidence for each choice alongside its cost or accuracy where measured.

      | Job | Model | Why |
      |---|---|---|
      | Judge each part of an answer; what someone means aloud; whether a hint or reply gives the answer away | `typesafe/jev-1.16` | With the second reader: 1 of 343 wrong answers let through, 6 of 298 others missed, 0.1 s, $0.00003 |
      | Judge when unsure; plain changes asked for in conversation | `anthropic/claude-haiku-5.5` | As accurate here as Sonnet, faster, a tenth of the price |
      | What a long answer on someone's own card has to contain | `anthropic/claude-haiku-5.5` | On 92 invented cards 190 of 207 replies were judged fairly, against 141 by where the lines break; $0.00004 a card |
      | Which field of a note is its answer; whether a changed idea leaves a question right | `typesafe/jev-1.16` | 18 of 20 note types, and 17 of 17 changes |
      | One-line feedback; hints; new wordings; conversation | `anthropic/claude-sonnet-5.6` | 0.8 s, precise |
      | Which ideas, in what order | `anthropic/claude-opus-5.6` | Best blind, and one call a topic |
      | Lessons and questions | `anthropic/claude-sonnet-5.6` | As good to read, sooner and cheaper |
      | Drawn steps and playthings | `anthropic/claude-sonnet-5.6` | A third of the cost of Opus, nearly as good; cheaper models misplace things |
      | Where to cut a prose text into lines | `anthropic/claude-haiku-5.5` | As good as Sonnet once code has checked it, a twentieth of the price, 1.5 s |
      | Engravings for a lesson | `microsoft/mai-image-2.7-flash` | $0.013 each and it keeps the same people from step to step; the other cheap ones keep what they are sent. It will not draw children |
      | Look at an engraving | `google/gemini-decision-2` | $0.0005; caught 5 of 6 bad pictures and passed 35 of 41 good ones |
      | Read PDFs, pictures, audio, video | `google/gemini-helium` | Takes all of them |
      | Pictures | `google/gemini-nano-banana-3` | Nine on one transparent sheet for $0.05 |
      | Likeness between ideas | `google/gemini-embedding-2` | |
      | Speech | `inworld/inworld-tts-2-flash` | 0.7 s |
      | Listening | `microsoft/mai-transcribe-2.5` | 0.9 s, word-perfect |

   3. For typed and spoken answers that need a model, use JEV first and Haiku as the only second reader. [Eval Loop 2](https://overmind.mistystep.io/things/thing-06hbb47vqp87lkl8) ruled out GPT-6 Luna as a replacement. With the first reader unavailable, Luna agreed with the teacher on 33 of 36 answers (91.7%), passing one wrong answer and missing two. Its 2.30 s median included Codex startup.
