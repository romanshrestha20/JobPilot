# ADR 0007: One correction call per draft attempt

- **Status:** Accepted 2026-10-31 (approved by the project owner before implementation).
- **Related:** `src/features/job-drafts/application/generate-draft.ts`, `domain/correction.ts`,
  `domain/prompt.ts` (`buildCorrectionPrompt`), [ADR 0004](0004-local-only-ollama-for-candidate-data.md),
  `docs/security.md` ("Job drafts"), `docs/ai-eval.md`.

## Context

Drafts made one model call per attempt, and an answer the grounding rules emptied failed as
`invalid_output`, which the queue retried. The model ran at temperature 0, so a retry repeated the same
prompt and got the same answer back: a measured run of `qwen2.5:7b-instruct` returned byte-identical
text on every repeat (`identicalOutputShare` 1). Completion was 10 of 20 CV runs and 4 of 20 letters, with
no provider failures at all; every loss came from grounding, and reading the rejected sentences showed
the rules were right (the model added outcomes, praise and claims its cited facts do not state).

## Decision

- An attempt makes the draft call and, only if grounding removed items (or a letter kept fewer than two
  paragraphs), **one** correction call. Never more: at most two calls per attempt, six per run.
- The correction sends the **same allowlisted user message** and the same system rules, plus fixed
  guidance strings chosen by the rejection codes (`CORRECTIONS`). The rejected model text is never sent
  back, so the request is still exactly the allowlist plus code-written text.
- Its answer is grounded by the same rules. Only items that passed are used: a CV keeps the first
  answer's summary when it passed (else the correction's) and adds new bullets from the other answer; a
  letter is one whole answer, never a mix. The stored prompt version gets `+correction` when the
  correction contributed.
- Failures are told apart. A well-formed answer that keeps nothing after the correction ends as
  `unsupported_content` and is **not** retried by the queue (the same profile meets the same rules).
  Provider faults and malformed answers (`invalid_output`) are retried as before; a retry samples at
  temperature 0.4 so it is not a replay. Answers are capped at 1 500 output tokens.
- The gateway is unchanged: it still has no retry, repair or fallback. The correction is a feature
  decision in `job-drafts`.

## Consequences

- Up to twice the model time for a run that needs a correction; none for one that does not.
- `unsupported_content` is a new stored failure code (migration `0013`, which widens the CHECK).
- The worker and the evaluation harness share `generateDraft`, so the harness measures exactly what
  runs in production, including the correction and the queue's bounded retries.
- Made in the same work, and recorded in `docs/security.md`: grounding runs per sentence (an item
  keeps its passing sentences), and a CV whose model summary fails in both answers uses the
  candidate's own summary or headline fact instead of failing, marked `+own-summary`. So a CV ends as
  `unsupported_content` only when the profile has neither.

## Revision (2026-10-31, same day, after measuring)

Measured on the tuning split with Ollama's own timings (`docs/ai-eval.md`): a call spends about 2.5 s
reading ~1 000 prompt tokens and about 15 s writing ~150 answer tokens (schema-constrained decoding,
about 9 tokens/s), so a run's time is roughly proportional to its calls. The correction was made in 15 of
20 tuning runs, never changed whether a run completed, and added something to only 1 of 6 CVs.

- **Narrower trigger.** A correction is made only when nothing is storable, a letter keeps fewer than
  two paragraphs or its kept text names none of the candidate's skills, or a CV keeps no bullet although
  the input has `evidence:` facts. Not for a lost bullet next to kept ones, and not for a CV that fell
  back to the own summary (the correction failed the same way in 3 of 3 such tuning runs).
- **Letters are chosen by substance first.** Between the two answers, the letter that names the
  candidate's skills wins, then more paragraphs, then fewer removals.
- **Two or three paragraphs in the schema.** The model's letter schema requires 2 to 3 paragraphs;
  Ollama constrains generation with it. The prompt alone produced one-paragraph letters.
- **Own paragraph.** A letter whose kept text still names none of the candidate's skills gets one
  paragraph written by code from the candidate's own facts (`withOwnParagraph`), marked `+own-paragraph`,
  as the CV's own summary is. A paragraph count alone rewarded letters of "I am applying for ..." and
  "I speak English."; the evaluation now counts such a letter as a defect
  (`letter_without_candidate_skill`).

Tuning split, before and after (20 runs each, same machine, idle): model calls 35 to 27, p50 latency
26 s to 18 s, p95 60.5 s to 59.7 s, letters with a structural defect 2 of 10 to 0 of 10. The hollow-letter
check did not exist for the before run; in the intermediate runs without the own paragraph it found 4
and 5 of 10, with it 0 of 10. These are tuning numbers; the holdout result is in `docs/ai-eval.md`.

## Revision 2 (2026-11-01, after holdout 2)

The holdout 2 audit (`docs/ai-eval.md`) found four faults; each is fixed in grounding, not in the
prompts, the thresholds or the number of calls:

- **The role's title is not the candidate's skill.** The "names a candidate skill" test behind the
  correction trigger, the letter choice and the own paragraph now ignores the job's title and company
  (`mentionsCandidateSkill`). "I am applying for the Ruby Developer role" plus "I speak English." had
  passed as a letter about the candidate.
- **No paragraph of skill names alone.** The own paragraph is written only from evidence. A profile
  without evidence keeps the letter the model's grounded text gives; "My skills include A, B and C"
  is no longer written.
- **Skill levels are checked.** A level word applies to the skills listed after it; "advanced" for a
  skill the candidate rated intermediate is `unsupported_claim`. A lower level passes.
- **Thousands separators.** "40,000" and "40000" are the same number.

Holdout 2 sentences were read to find the level rule's false positives, so holdout 2 is now a tuning
set; the next independent result needs a new holdout.
