---
surface: https://scry.mistystep.io/study
covers: [internal/exact, internal/speech, internal/web, internal/app]
checks:
  - test: go test ./internal/exact ./internal/speech ./internal/app ./internal/web -run "Test.*(ReviewCloze|CorrectNATO|VoiceCard|VOICE1|Speech|Transcrib|Exact|S111_2)"
---
# Recall in the format the card requires

## Journey

Answer a conceptual card by typing or speaking, recall a cloze or exact line, and study by voice with an agent.

## Contracts

Waiting Study shows just the current prompt with a spoiler-safe subject. Text grows to 45vh and wraps, preserving pasted and typed newlines. Enter checks, Shift+Enter inserts a newline, and IME composition stays intact. A touch keyboard says Return to check. Reveal records a graded blank attempt where allowed. Exact text checks words in order, distinguishes differences accessibly, and offers schedule-neutral Again. Cloze and linked materials protect the expected answer until the permitted reveal or grade.

**[VOICE-1] Dictate an answer.** Capture begins only on request. Stop releases the microphone and sends one bounded recording for transcription. Append the words to the current draft. Hold grading until the learner submits. Cancel, loss of permission, silence, interrupted capture and failed transcription preserve the draft. Keep raw audio out of logs and storage. A dedicated Gemini Transcribe credential can select direct transcription in live mode. Bound usage before sending and keep typing usable when the budget runs out.

Voice agents receive private card and audio/transcription capabilities through the documented bearer workflow. They ask for recall before disclosing the canonical answer, use model judgment for conceptual answers and obtain a transcript before saving when speech is used. Speech has separate metered admission, uses duration derived from the audio, and returns a deterministic fake by default in test mode. The [batch intent](study-in-batches-with-an-agent.md) specifies ordered submission, lookahead and retry.
