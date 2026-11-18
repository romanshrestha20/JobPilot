# ADR 0008: Structured candidate profile (experience, education, projects)

- **Status:** Accepted 2026-11-03 by the owner ("implement ADR 0008"), with the proposed answer to
  every open question below. Implemented in the same change; migration `0014` is generated and **not
  applied** (applying it needs separate approval).
- **Related:** `src/features/candidate-profile/`, `src/features/candidate-profile/reader.ts`
  (`DraftProfile`), `src/features/job-drafts/domain/model-input.ts`, `docs/progress.md` ("Next": drafts for
  thin profiles).

## Context

The profile today is one row (`candidate_profile`: headline, summary, location, years, languages, work
modes) plus up to 50 skills, each with one free-text `evidence` field of at most 500 characters. There is
nowhere to record a job, an internship, a degree or a project as its own entry. The consequences:

- Candidates with little employment history (the main audience) have nowhere to put the projects that
  are their real evidence, so they end up as skills-only profiles. Those are the profiles whose CV
  draft fails and whose letter has one paragraph (Known issues).
- Evidence is per skill, so one piece of work that used four skills is either repeated four times or
  attached to one skill. Drafts then tie a skill to another skill's work (the GraphQL finding).
- Later features (CV import, GitHub import) need a structured place to save the entries a user
  approves. Without one, an import can only paste text into `summary`.

## Decision (proposed)

### Scope of this phase

Manual entry only. This phase adds **three entry types** with add, edit and delete, plus a profile
completeness checklist on the profile page. **Not in this phase:** sending the new data to drafts or
matching (phase 1b, below), imports, AI suggestions, and source or provenance records.

### Data model

Three tables in `src/features/candidate-profile/schema.ts`. Each follows the existing `candidate_skill`
rules: `user_id NOT NULL REFERENCES user(id) ON DELETE CASCADE`, every query scoped by owner, CHECK
constraints repeating the Zod limits, `timestamptz` timestamps.

| Table                  | Fields (besides `id`, `user_id`, timestamps)                                                                                                             | Cap per user |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `candidate_experience` | `kind` (`job`, `internship`, `volunteer`), `title` (1–120), `organisation` (1–120), `start_month`, `end_month` (null = ongoing), `description` (≤ 1000)  | 30           |
| `candidate_education`  | `institution` (1–120), `qualification` (≤ 120, e.g. "BSc"), `field_of_study` (≤ 120), `start_month`, `end_month` (null = ongoing), `description` (≤ 500) | 10           |
| `candidate_project`    | `name` (1–120), `contribution` (≤ 500, what _the candidate_ did), `description` (≤ 1000), `url` (≤ 2048, `http(s)` only), `start_month`, `end_month`     | 30           |

- **Months, not days.** `*_month` columns are `date` with a CHECK that the day is 1 and the year lies
  between 1950 and 2100, plus `end_month IS NULL OR end_month >= start_month`. CVs give months; asking for
  a day invents precision. `start_month` is required for experience and optional for education and
  projects.
- **`contribution` is separate from `description` on projects.** A description says what the project
  is; the contribution says what the candidate did. Only the contribution can later support a "built
  X" claim. This is the field a GitHub import must ask the user to fill in, because repository languages
  do not show who wrote what.
- **Project URL** is stored and rendered as a link (`rel="noopener noreferrer nofollow"`) and is never
  fetched by the server, the same rule as job links.
- **No location on entries.** Location is already excluded from drafts, and adding more of it adds PII
  without a consumer.
- **No ordering column.** Lists sort by `end_month DESC NULLS FIRST, start_month DESC, id` (ongoing
  first, the usual CV order).
- **No `source` column.** Imports will record where a suggestion came from in their own records and
  copy only approved values into these tables. Verified profile data never carries unreviewed
  provenance, and re-importing never overwrites it.
- **Limits** are enforced under a per-user `pg_advisory_xact_lock`, exactly as in
  `skills/repository.ts`, so two simultaneous requests cannot pass the cap. Lists are bounded by the cap.
- Text fields use the same control-character and trimming rules as skills (`skills/validation.ts`).

### Code layout

Three subfolders next to the existing `skills/`, each with the same files: `experience/`, `education/`
and `projects/`, each holding `validation.ts`, `repository.ts`, `service.ts`, `actions.ts`, `form.ts` and
tests. UI components go in `ui/`, and `index.ts` exports them. Shared month parsing and the text rules
move into one helper in the module (`entry-fields.ts`), not into `src/lib`. No new module and no new
dependency.

Use cases follow the skills naming: `listMyExperience`, `addMyExperience`, `updateMyExperience`,
`removeMyExperience`, and the same for education and projects. Results follow the usual pattern:
`not_found` for a missing, malformed or foreign id; `limit_reached`; `invalid` with Zod issues.

### UI

- `/profile` becomes a sectioned page: About you (the existing form, which keeps headline, summary,
  location, years, languages and work modes together), Experience, Projects, Education, Skills. The
  checklist at the top links to the section that completes each item. (The proposal listed languages
  and work preferences as their own section; splitting the existing form would have changed the
  profile service's replace-all update, so it stays one form.)
- Each entry saves on its own (add, edit or delete one entry at a time), so there is no long form to
  lose and every section can be skipped. A failed save keeps every entered value and shows the error
  beside its field (the existing `useActionState` form pattern).
- Plain-language prompts, for example on experience: "A job, internship or volunteer role. For
  university or personal work, add a project instead."
- **Completeness** is computed in code on read and never stored: a checklist ("5 of 7 done") of
  headline, summary, at least one experience or project, at least one skill, at least one skill or
  entry with a description, languages, and work modes. It names what is missing; it is not a score and
  does not feed matching.
- Accessibility target WCAG 2.2 AA: every action works by keyboard, labels are visible, and save results
  are announced through a polite live region. Each new form gets the keyboard and error-state e2e
  checks the skills form has.

A guided multi-step wizard for first-time setup can later be layered over the same actions. It is not
part of this phase.

### What does not change in this phase

- **Drafts:** `DraftProfile` (`reader.ts`) and `model-input.ts` are not extended, so none of the new
  fields can reach a model. A test asserts this. (Superseded by phase 1b below.)
- **Matching:** `match-v1` keeps using the user-entered `yearsOfExperience` and skills. Years are not
  derived from experience dates, because that would change scores silently; it is a `match-v2` decision.

### Phase 1b (implemented 2026-11-03, after the owner's go-ahead)

Owner's decisions: proceed; education stays out of draft input; link skills to entries; use the
project `contribution`, never the description; run a new independent holdout before shipping; do
not apply migrations. What was built:

- **Skill links:** `candidate_experience_skill` and `candidate_project_skill` (migration `0015`,
  generated, not applied), with composite foreign keys `(entry_id, user_id)` and `(skill_id,
user_id)` (unique `(id, user_id)` added to the three parent tables). Up to 15 per entry, picked
  with checkboxes in the experience and project forms; removing the skill removes the link.
- **Facts:** `role:N` ("Internship: Developer intern at Brightwave Oy, from May 2023 to August 2023. Skills used: TypeScript"), `evidence:role:N` (the role's description), `project:N` (name,
  months, linked skills) and `evidence:project:N` (the contribution). The evidence ids start with
  `evidence:`, so the existing evidence rules (a CV bullet must cite evidence, the stand-in model,
  the evaluation) apply unchanged. At most 5 roles and 5 projects, most recent first, to stay within
  the prompt budget. A profile with no entries produces exactly the input it did before, so no
  existing draft turns out of date.
- **Grounding:** two new rules. (1) A skill named in the same clause as a piece of cited work must be
  tied to it by the candidate: written in that work's text, linked to its role or project, the
  skill whose evidence it is, or named in any of the candidate's evidence about the same work
  (`unlinked_skill`). A skill stated in its own clause ("I have skills in Docker") is not attached.
  This also closes the holdout 3 GraphQL and Linux-on-Kubernetes findings. (2) Next to a cited role,
  employment words (job, employed, position, full-time, ...) must come from a cited fact, so an
  internship or volunteer role is not written up as a job (`unsupported_claim`).
- **Prompts** `v6`: the new facts, the tie rule, "an internship or a volunteer role is not a job",
  and "never work out a length of time from dates". A new correction text for `unlinked_skill`.
- **Personal work (added 2026-11-09):** a sentence that names a role or project without citing that
  entry's own evidence may only restate the entry, so a project's `contribution` or a role's
  description is the only source of personal work. A tie through other evidence needs two shared
  words, not one. Known gap: a sentence that does not cite the project at all is not checked by this
  rule (holdout 5 stored one such sentence).
- **Measured before shipping:** `docs/ai-eval.md`, "Holdout 4" (tuning data) and "Holdout 5" (independent,
  2026-11-09): 8 of 9 computed criteria met, letter structural defects missed (0.16, target 0.10), human
  audit not done. **Phase 1b is implemented and measured, and is not complete or shipped:** migrations
  `0014` and `0015` are not applied outside the test database.

_Original proposal, superseded by the implementation above (the ids became `role:N`, `evidence:role:N`, `project:N` and `evidence:project:N`):_ Let drafts use experience and project entries: extend `DraftProfile` and `buildModelInput` with
`experience:N` and `project:N` facts. Each project fact is built from `contribution`, not
`description`, so a project the candidate only took part in cannot become a "built X" claim. Teach
grounding that these facts count as evidence, bump `PROMPT_VERSIONS`, and re-run the draft holdout
before shipping. It is kept separate because it changes what reaches the model and needs evaluation,
following the rule in `docs/security.md` that the allowlist changes only on purpose.

## Consequences

- One migration (`0014`) adding three tables and no change to existing columns, so existing rows and
  queries are untouched. Rollback is dropping the three tables.
- About 15 new source files mirroring `skills/`, so some repetition in exchange for the established,
  reviewed pattern.
- Tests: unit tests (validation and service against an in-memory repository); integration tests
  (cross-user negatives on every operation, caps under concurrency, CHECK constraints, cascade on user
  delete); a privacy test that `DraftProfile` and the model request are byte-identical with and without
  entries; and e2e tests (add, edit and delete by keyboard; a failed save keeps values; mobile layout).
- `docs/architecture.md` (module table), `docs/security.md` (new user data, never logged, URL never
  fetched) and `docs/progress.md` are updated with the implementation.

## Open questions (answered 2026-11-03: the proposed answer to each)

1. **Certifications** in this phase (a fourth table: name, issuer, issued month), or later? Proposed:
   later; languages already exist.
2. **Linking skills to entries** ("used React in this project") through join tables. This would
   directly fix the skill-tied-to-another-skill's-work problem in drafts. Proposed: phase 1b, together
   with the draft changes that use it.
3. **Sectioned page versus wizard** as the primary editor. Proposed: sectioned page now, wizard later.
4. **`end_month` null means "ongoing".** Is a separate "unknown end date" state needed? Proposed: no.
