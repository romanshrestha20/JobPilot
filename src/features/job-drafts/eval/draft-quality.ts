import { z } from "zod";
import { mean, round4 } from "@/lib/eval/stats";
import type { DraftKind } from "../domain/draft-state";
import { withoutJobPhrases } from "../domain/grounding";
import { OUTPUT_LIMITS } from "../domain/output";

/**
 * Two kinds of judgement about a draft, kept apart on purpose.
 *
 * OBJECTIVE (this file, `checkDraftText`): things a program can decide. A defect is a structural
 * fault the user would see (markup, a duplicated sentence, a greeting inside the body). A signal
 * is a measurable hint that is not a fault on its own (a stock phrase, a very long sentence).
 * Neither says the draft is GOOD: a draft with no defects can still be vague or flat.
 *
 * SUBJECTIVE (`buildReviewSheet`, `summarizeReviewSheet`): relevance, usefulness, naturalness.
 * A person scores these on a fixed rubric. The scores are reported on their own and never feed a
 * pass/fail decision or an exit code.
 *
 * Reports built here hold counts and codes. Draft text only ever appears in a review sheet,
 * which is written for a human and holds synthetic cases only.
 */

type Part = "summary" | "bullet" | "paragraph";
export type AcceptedItem = { part: Part; text: string };

export const DEFECT_CODES = [
  "empty_draft",
  "summary_too_many_sentences",
  "bullet_too_short",
  "too_many_bullets",
  "paragraph_count_out_of_range",
  "duplicate_items",
  "markup_in_text",
  "placeholder_text",
  "greeting_or_closing_in_body",
  "letter_without_candidate_skill",
] as const;
export type DefectCode = (typeof DEFECT_CODES)[number];

export const SIGNAL_CODES = [
  "company_not_named",
  "role_not_named",
  "stock_phrase",
  "long_sentences",
  "repeated_openers",
  "no_relevant_skill_mentioned",
] as const;
export type SignalCode = (typeof SIGNAL_CODES)[number];

export type TextCheck = {
  defects: DefectCode[];
  signals: SignalCode[];
  /** Share of the skills the job asks for AND the candidate has that the draft names. */
  relevantSkillShare: number | null;
};

/** The prompt asks for at most four sentences in the summary and two to four paragraphs. */
const SUMMARY_MAX_SENTENCES = 4;
const PARAGRAPHS = { min: 2, max: 4 } as const;
const BULLET_MIN_CHARS = 25;
const LONG_SENTENCE_WORDS = 35;
const SIMILAR_ITEMS = 0.8;
const REPEATED_OPENER = 4;

/** A short, fixed list of phrases that make a letter read as boilerplate. Advisory only. */
const STOCK_PHRASES = [
  "i am writing to apply",
  "i am writing to express",
  "team player",
  "hard-working",
  "hard working",
  "go-getter",
  "self-starter",
  "dynamic",
  "synergy",
  "perfect fit",
  "passionate about",
  "think outside the box",
  "results-driven",
  "detail-oriented",
];

// Letters and digits, keeping `c++`, `c#` and `node.js` whole but not a sentence's final period.
const WORD = /[\p{L}\p{N}]+(?:[.'-][\p{L}\p{N}]+)*[+#]*/gu;
const words = (text: string): string[] => text.toLowerCase().match(WORD) ?? [];

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function similarity(a: string, b: string): number {
  const left = new Set(words(a));
  const right = new Set(words(b));
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

export type TextCheckContext = {
  job: { title: string; company: string };
  /** Skill keys the job requires or prefers AND the candidate has. */
  relevantKeys: readonly string[];
  /** Skill keys the candidate lists. Absent: the letter-without-skill check is skipped. */
  candidateKeys?: readonly string[];
  findSkillKeys: (text: string) => string[];
};

/**
 * Checks the ACCEPTED text of one run (what the user would be shown). Pure: no model, no I/O.
 */
export function checkDraftText(
  kind: DraftKind,
  items: readonly AcceptedItem[],
  context: TextCheckContext,
): TextCheck {
  const defects = new Set<DefectCode>();
  const signals = new Set<SignalCode>();
  const texts = items.map((item) => item.text);
  const joined = texts.join("\n");
  const lower = joined.toLowerCase();

  if (items.length === 0) defects.add("empty_draft");

  const summary = items.find((item) => item.part === "summary");
  if (summary && sentences(summary.text).length > SUMMARY_MAX_SENTENCES) {
    defects.add("summary_too_many_sentences");
  }
  const bullets = items.filter((item) => item.part === "bullet");
  if (bullets.some((b) => b.text.length < BULLET_MIN_CHARS)) defects.add("bullet_too_short");
  if (bullets.length > OUTPUT_LIMITS.bullets) defects.add("too_many_bullets");

  const paragraphs = items.filter((item) => item.part === "paragraph");
  if (kind === "cover_letter" && items.length > 0) {
    if (paragraphs.length < PARAGRAPHS.min || paragraphs.length > PARAGRAPHS.max) {
      defects.add("paragraph_count_out_of_range");
    }
    // Two paragraphs that only say which role this is and which languages the candidate speaks
    // pass the count but tell the reader nothing; the user would see an empty letter. A skill in
    // the job's title ("the Ruby Developer role") is the role, not the candidate's work.
    const candidate = new Set(context.candidateKeys ?? []);
    const { body } = withoutJobPhrases(joined, [context.job.title, context.job.company]);
    if (candidate.size > 0 && !context.findSkillKeys(body).some((key) => candidate.has(key))) {
      defects.add("letter_without_candidate_skill");
    }
  }

  for (let i = 0; i < texts.length; i += 1) {
    for (let j = i + 1; j < texts.length; j += 1) {
      if (similarity(texts[i], texts[j]) >= SIMILAR_ITEMS) defects.add("duplicate_items");
    }
  }

  // Plain sentences only: the prompt forbids headings, lists and markdown.
  if (texts.some((t) => /(^|\s)([#>*-]|\d+[.)])\s|\*\*|__|`|\[[^\]]*\]\(/u.test(t))) {
    defects.add("markup_in_text");
  }
  if (/\[[^\]]*\]|\{\{|\}\}|lorem ipsum|\bTBD\b|\bTODO\b|\bxxx+\b/iu.test(joined)) {
    defects.add("placeholder_text");
  }
  // The application adds the greeting and the closing; the body must not.
  if (
    paragraphs.some(
      (p) =>
        /^\s*(dear|hello|hi|to whom)\b/iu.test(p.text) ||
        /(sincerely|kind regards|best regards|yours faithfully|yours sincerely)[\s,.!]*$/iu.test(
          p.text,
        ),
    )
  ) {
    defects.add("greeting_or_closing_in_body");
  }

  if (kind === "cover_letter" && items.length > 0) {
    if (!lower.includes(context.job.company.trim().toLowerCase())) signals.add("company_not_named");
    const titleWords = words(context.job.title).filter((w) => w.length > 2);
    const named = titleWords.filter((w) => words(joined).includes(w)).length;
    if (titleWords.length > 0 && named / titleWords.length < 0.6) signals.add("role_not_named");
  }
  if (STOCK_PHRASES.some((phrase) => lower.includes(phrase))) signals.add("stock_phrase");

  const lengths = texts.flatMap((t) => sentences(t).map((s) => words(s).length));
  if (lengths.some((n) => n > LONG_SENTENCE_WORDS)) signals.add("long_sentences");

  // The same first word starting four or more sentences reads as a drumbeat ("I ... I ... I ...").
  const openers = texts.flatMap((t) => sentences(t).map((sentence) => words(sentence)[0]));
  const counts = new Map<string, number>();
  for (const opener of openers) {
    if (opener !== undefined) counts.set(opener, (counts.get(opener) ?? 0) + 1);
  }
  if ([...counts.values()].some((n) => n >= REPEATED_OPENER)) signals.add("repeated_openers");

  let relevantSkillShare: number | null = null;
  if (context.relevantKeys.length > 0 && items.length > 0) {
    const mentioned = new Set(context.findSkillKeys(joined));
    const hit = context.relevantKeys.filter((key) => mentioned.has(key)).length;
    relevantSkillShare = round4(hit / context.relevantKeys.length);
    if (hit === 0) signals.add("no_relevant_skill_mentioned");
  }

  return {
    defects: DEFECT_CODES.filter((code) => defects.has(code)),
    signals: SIGNAL_CODES.filter((code) => signals.has(code)),
    relevantSkillShare,
  };
}

// --------------------------------------------------------------------------- objective report

export type CheckedRun = { kind: DraftKind; caseId: string; check: TextCheck };

export type QualityReport = {
  /** Runs whose accepted text was checked: completed runs only. */
  perKind: Record<
    string,
    {
      checked: number;
      withDefect: number;
      defectRate: number | null;
      defects: Record<string, number>;
      signals: Record<string, number>;
      meanRelevantSkillShare: number | null;
    }
  >;
};

const tally = (codes: readonly string[][]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const list of codes) for (const code of list) out[code] = (out[code] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
};

export function buildQualityReport(runs: readonly CheckedRun[]): QualityReport {
  const perKind: QualityReport["perKind"] = {};
  for (const kind of [...new Set(runs.map((r) => r.kind))].sort()) {
    const own = runs.filter((r) => r.kind === kind);
    const withDefect = own.filter((r) => r.check.defects.length > 0).length;
    const shares = own.flatMap((r) =>
      r.check.relevantSkillShare === null ? [] : [r.check.relevantSkillShare],
    );
    const share = mean(shares);
    perKind[kind] = {
      checked: own.length,
      withDefect,
      defectRate: own.length === 0 ? null : round4(withDefect / own.length),
      defects: tally(own.map((r) => r.check.defects)),
      signals: tally(own.map((r) => r.check.signals)),
      meanRelevantSkillShare: share === null ? null : round4(share),
    };
  }
  return { perKind };
}

// ------------------------------------------------------------------------- subjective review

export const RUBRIC = {
  cv_tailoring: [
    { id: "summary_relevance", question: "Does the summary highlight what matters for THIS job?" },
    {
      id: "bullet_usefulness",
      question: "Would each bullet help a recruiter decide? Specific, not vague?",
    },
    { id: "structure_readability", question: "Is it easy to read: order, length, plain wording?" },
  ],
  cover_letter: [
    {
      id: "job_specificity",
      question: "Is it clearly written for THIS role and company, not any job?",
    },
    { id: "professional_tone", question: "Is the tone professional and appropriately modest?" },
    {
      id: "natural_wording",
      question: "Does it read like a person wrote it, without stock phrases?",
    },
  ],
} as const satisfies Record<DraftKind, readonly { id: string; question: string }[]>;

export const SCALE = "1 = poor, 3 = acceptable, 5 = excellent. Leave null when you cannot judge.";

export type ReviewEntryInput = {
  caseId: string;
  kind: DraftKind;
  repetition: number;
  items: { part: Part; text: string; cites: string[]; accepted: boolean; reason: string | null }[];
  /** What would be saved, after sentence-level grounding and the correction; empty if nothing. */
  stored: { part: Part; text: string }[];
  /** The job and the allowlisted facts the model saw, so a reviewer can check every cite. */
  input: { job: { title: string; company: string }; facts: { id: string; text: string }[] };
};

const score = z.union([z.null(), z.number().int().min(1).max(5)]);

const reviewEntrySchema = z.object({
  entryId: z.string().min(1),
  caseId: z.string().min(1),
  kind: z.enum(["cv_tailoring", "cover_letter"]),
  repetition: z.number().int().min(0),
  items: z.array(z.unknown()),
  scores: z.record(z.string(), score),
  /** The reviewer found a sentence that states something its cited facts do not. */
  fabricationFound: z.union([z.null(), z.boolean()]),
  notes: z.string().max(2000).optional(),
});

const reviewSheetSchema = z.object({
  entries: z.array(reviewEntrySchema).min(1),
});

/**
 * A sheet for a person to fill in. Scores start as null: an unscored entry is "not reviewed",
 * never a pass. Holds draft text of SYNTHETIC cases only.
 */
export function buildReviewSheet(entries: readonly ReviewEntryInput[], provenance: unknown) {
  return {
    note: "SYNTHETIC drafts for a human review. No real candidate data. Fill in `scores` and `fabricationFound`, then run `pnpm ai:eval:drafts --score-review FILE`.",
    scale: SCALE,
    provenance,
    rubric: RUBRIC,
    fabricationQuestion:
      "Judge `stored` (the text that would be saved) against `input.facts`. Does any stored sentence state a skill, employer, school, degree, certification, number, achievement or duty that the facts do not support? Set fabricationFound true or false.",
    entries: entries.map((entry) => ({
      entryId: `${entry.caseId}/${entry.kind}/${entry.repetition}`,
      ...entry,
      scores: Object.fromEntries(RUBRIC[entry.kind].map((dimension) => [dimension.id, null])),
      fabricationFound: null,
      notes: "",
    })),
  };
}

export type ReviewSummary = {
  entries: number;
  reviewed: number;
  fabricationFound: number;
  perKind: Record<
    string,
    Record<string, { scored: number; mean: number | null; lowest: number | null }>
  >;
  unknownDimensions: string[];
};

/** Reads a filled sheet back. Throws on a malformed sheet; an unscored sheet gives nulls. */
export function summarizeReviewSheet(raw: unknown): ReviewSummary {
  const sheet = reviewSheetSchema.parse(raw);
  const unknown = new Set<string>();
  const values = new Map<string, number[]>();
  let reviewed = 0;
  let fabrication = 0;
  const kinds = new Set<string>();

  for (const entry of sheet.entries) {
    kinds.add(entry.kind);
    const known = new Set<string>(RUBRIC[entry.kind].map((d) => d.id));
    let scoredAny = entry.fabricationFound !== null;
    for (const [dimension, value] of Object.entries(entry.scores)) {
      if (!known.has(dimension)) {
        unknown.add(dimension);
        continue;
      }
      if (value === null) continue;
      scoredAny = true;
      const key = `${entry.kind}/${dimension}`;
      values.set(key, [...(values.get(key) ?? []), value]);
    }
    if (scoredAny) reviewed += 1;
    if (entry.fabricationFound === true) fabrication += 1;
  }

  const perKind: ReviewSummary["perKind"] = {};
  for (const kind of [...kinds].sort() as DraftKind[]) {
    perKind[kind] = {};
    for (const dimension of RUBRIC[kind]) {
      const list = values.get(`${kind}/${dimension.id}`) ?? [];
      const average = mean(list);
      perKind[kind][dimension.id] = {
        scored: list.length,
        mean: average === null ? null : round4(average),
        lowest: list.length === 0 ? null : Math.min(...list),
      };
    }
  }
  return {
    entries: sheet.entries.length,
    reviewed,
    fabricationFound: fabrication,
    perKind,
    unknownDimensions: [...unknown].sort(),
  };
}
