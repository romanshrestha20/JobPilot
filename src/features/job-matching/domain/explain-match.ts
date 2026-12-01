import type {
  ComponentResult,
  GroundedRequirements,
  MatchBreakdown,
  MatchProfile,
  SkillResult,
} from "@/features/job-analysis";

/**
 * Explanation and improvement suggestions for a `match-v1` result, written by code from computed
 * facts only (docs/ai-architecture.md section 7.9). No model, clock, locale or randomness: the
 * same inputs always give the same text. Nothing here changes the score or the stored profile.
 */

/**
 * The `match-v1` wording and threshold the sentences reuse (`COMPONENT_LABELS`,
 * `NOT_ASSESSABLE_TEXT`, `MIN_COVERAGE`), passed in by the composition root so this file has no
 * runtime imports and cannot drift from the scorer's own texts.
 */
export type ExplanationTexts = {
  componentLabels: Record<ComponentResult["id"], string>;
  notAssessable: Record<Extract<ComponentResult, { assessable: false }>["reason"], string>;
  minCoverage: number;
};

/** What a sentence rests on: `component:<id>`, `skill:<list>:<key>` or `coverage`. */
export type ExplanationBasis = string;

export type ExplanationSentence = { text: string; basis: ExplanationBasis[] };

export type MatchExplanation = { sentences: ExplanationSentence[] };

export type SuggestionKind = "add_skill" | "describe_skill";

export type MatchSuggestion = {
  kind: SuggestionKind;
  list: SkillResult["list"];
  key: string;
  name: string;
  /** The job sentence the requirement came from (untrusted job text, shown as plain text). */
  quote: string;
  /** Conditional advice; never says the candidate has the skill. */
  text: string;
  /**
   * The score `match-v1` would give a copy of the profile with only this change, or null when
   * the current result has no score or the change would not produce one.
   */
  estimate: { current: number; estimated: number } | null;
};

export type MatchSuggestions = {
  /** Why there are no suggestions, when there are none for a reason the page should say. */
  unavailable: "profile_has_no_skills" | null;
  items: MatchSuggestion[];
  /** Suggestions beyond `MAX_SUGGESTIONS`, not shown. */
  hiddenCount: number;
};

export const MAX_SUGGESTIONS = 8;

/** Shown with every estimate: it is the same overlap measure, not a hiring chance. */
export const ESTIMATE_NOTE =
  "Estimated scores are what this match would show if the change were true and added to your profile. They measure overlap with the stated requirements, not your chances of being hired.";

/**
 * Placeholder detail for the hypothetical skill. `match-v1` counts a skill fully when it has a
 * level and years or evidence; only the presence of these values is read, never their content,
 * and they exist only in the copied profile passed to the scorer.
 */
const HYPOTHETICAL_DETAIL = { level: "stated", yearsOfExperience: null, evidence: "stated" };

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const withoutFinalStop = (text: string) => text.replace(/\.$/, "");
const percent = (score: number) => `${Math.round(score * 100)}%`;

type Assessed = Extract<ComponentResult, { assessable: true }>;

/**
 * Percent met and weight. The score is a share of the assessed weight only, so when parts were
 * left out the nominal weight is not what the part counts for: both are then given, the
 * effective share being this part's weight over the total assessed weight.
 */
function measure(component: Assessed, assessedWeight: number): string {
  const effective = Math.round((component.weight * 100) / assessedWeight);
  const met = `${percent(component.score)} met`;
  return effective === component.weight
    ? `${met}, weight ${component.weight}%`
    : `${met}; nominal weight ${component.weight}%, ${effective}% of the assessed weight`;
}

/** First of the maxima in component order, so ties resolve the same way every time. */
function firstMax<T>(items: readonly T[], value: (item: T) => number): T | null {
  let best: T | null = null;
  let bestValue = 0;
  for (const item of items) {
    const v = value(item);
    if (v > bestValue) {
      best = item;
      bestValue = v;
    }
  }
  return best;
}

function contributionSentences(
  breakdown: MatchBreakdown,
  texts: ExplanationTexts,
): ExplanationSentence[] {
  const assessed = breakdown.components.filter((c): c is Assessed => c.assessable);
  const assessedWeight = assessed.reduce((sum, c) => sum + c.weight, 0);
  const top = firstMax(assessed, (c) => c.weight * c.score);
  const shortfall = firstMax(assessed, (c) => c.weight * (1 - c.score));
  const sentences: ExplanationSentence[] = [];

  // One part can be both; say so once rather than repeat the same figures in two sentences.
  if (top && shortfall && top.id === shortfall.id) {
    return [
      {
        text: `The largest contribution and the largest shortfall are both in ${lowerFirst(texts.componentLabels[top.id])} (${measure(top, assessedWeight)}).`,
        basis: [`component:${top.id}`],
      },
    ];
  }

  sentences.push(
    top
      ? {
          text: `${texts.componentLabels[top.id]} contributed most (${measure(top, assessedWeight)}).`,
          basis: [`component:${top.id}`],
        }
      : {
          text: "None of the assessed parts are met yet.",
          basis: assessed.map((c) => `component:${c.id}`),
        },
  );
  sentences.push(
    shortfall
      ? {
          text: `The largest shortfall is in ${lowerFirst(texts.componentLabels[shortfall.id])} (${measure(shortfall, assessedWeight)}).`,
          basis: [`component:${shortfall.id}`],
        }
      : {
          text: "Every assessed part is fully met.",
          basis: assessed.map((c) => `component:${c.id}`),
        },
  );
  return sentences;
}

/** "1 matched, 1 listed without detail and 2 not in your profile"; null if nothing to count. */
function skillCounts(skills: readonly SkillResult[]): string | null {
  const count = (state: SkillResult["state"]) => skills.filter((s) => s.state === state).length;
  const parts = [
    [count("matched"), "matched"],
    [count("listed"), "listed without detail"],
    [count("absent"), "not in your profile"],
    [count("unmapped"), "not compared"],
  ] as const;
  const shown = parts.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`);
  if (shown.length === 0) return null;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

function skillSentence(breakdown: MatchBreakdown): ExplanationSentence | null {
  // With no profile skills nothing was compared; the page already asks for skills.
  const compared = breakdown.skills.filter((s) => s.state !== "no_profile_skills");
  const parts: string[] = [];
  for (const list of ["required", "preferred"] as const) {
    const counts = skillCounts(compared.filter((s) => s.list === list));
    if (counts) parts.push(`${list} skills: ${counts}`);
  }
  if (parts.length === 0) return null;
  const text = parts.join("; ");
  return {
    text: `${text.charAt(0).toUpperCase()}${text.slice(1)}.`,
    basis: compared.map((s) => `skill:${s.list}:${s.key}`),
  };
}

function notAssessedSentence(
  breakdown: MatchBreakdown,
  texts: ExplanationTexts,
): ExplanationSentence | null {
  const left = breakdown.components.filter(
    (c): c is Extract<ComponentResult, { assessable: false }> => !c.assessable,
  );
  if (left.length === 0) return null;
  const items = left.map(
    (c) =>
      `${lowerFirst(texts.componentLabels[c.id])} (${lowerFirst(withoutFinalStop(texts.notAssessable[c.reason]))})`,
  );
  return {
    text: `Left out of the score, so not counted for or against you: ${items.join("; ")}.`,
    basis: left.map((c) => `component:${c.id}`),
  };
}

/**
 * Why the match is what it is, from the breakdown alone. Every number is copied from the
 * breakdown; every sentence lists what it rests on. No requirements means no explanation: the
 * page states that case itself.
 */
export function explainMatch(breakdown: MatchBreakdown, texts: ExplanationTexts): MatchExplanation {
  if (breakdown.status === "no_requirements") return { sentences: [] };

  const sentences: ExplanationSentence[] = [];
  if (breakdown.status === "insufficient_information") {
    sentences.push({
      text: `There is no score: the job and your profile give comparable detail for only ${breakdown.coverage}% of the scoring weight, and at least ${texts.minCoverage}% is needed.`,
      basis: ["coverage"],
    });
  } else {
    sentences.push(...contributionSentences(breakdown, texts));
  }
  const skills = skillSentence(breakdown);
  if (skills) sentences.push(skills);
  const left = notAssessedSentence(breakdown, texts);
  if (left) sentences.push(left);
  return { sentences };
}

export type SuggestInput = {
  requirements: GroundedRequirements;
  profile: MatchProfile;
  breakdown: MatchBreakdown;
  /** The real `match-v1` scorer; the estimate is never a second implementation. */
  score: (requirements: GroundedRequirements, profile: MatchProfile) => MatchBreakdown;
};

function suggestionText(kind: SuggestionKind, name: string): string {
  return kind === "add_skill"
    ? `If you have ${name}, add it to your profile with a level and years or evidence.`
    : `${name} is in your profile but has no level, years or evidence yet. If you can back it up, add them so it counts fully.`;
}

/**
 * Re-scores a copy of the profile with one skill fully described. The copy is new arrays and
 * objects; the caller's profile is never touched. Returns null unless both results are scored
 * and the skill really became "matched", so an estimate is only ever shown when it is true.
 */
function estimateFor(input: SuggestInput, skill: SkillResult): MatchSuggestion["estimate"] {
  const current = input.breakdown.score;
  if (input.breakdown.status !== "scored" || current === null) return null;
  const copy: MatchProfile = {
    ...input.profile,
    skills: [...input.profile.skills, { name: skill.name, ...HYPOTHETICAL_DETAIL }],
  };
  const next = input.score(input.requirements, copy);
  const changed = next.skills.find((s) => s.list === skill.list && s.key === skill.key);
  if (next.status !== "scored" || next.score === null || changed?.state !== "matched") return null;
  return { current, estimated: next.score };
}

const listRank = (list: SkillResult["list"]) => (list === "required" ? 0 : 1);

function bySuggestionOrder(a: MatchSuggestion, b: MatchSuggestion): number {
  const gainA = a.estimate ? a.estimate.estimated - a.estimate.current : -1;
  const gainB = b.estimate ? b.estimate.estimated - b.estimate.current : -1;
  if (gainA !== gainB) return gainB - gainA;
  if (a.list !== b.list) return listRank(a.list) - listRank(b.list);
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/**
 * Suggestions built from the skills the job asks for and the profile lacks (absent) or lists
 * without detail (listed). Unmapped skills are never suggested: they were not compared. Each
 * estimate comes from running the real scorer on a copied profile.
 */
export function suggestImprovements(input: SuggestInput): MatchSuggestions {
  const { breakdown } = input;
  if (breakdown.status === "no_requirements") {
    return { unavailable: null, items: [], hiddenCount: 0 };
  }
  if (breakdown.skills.some((s) => s.state === "no_profile_skills")) {
    return { unavailable: "profile_has_no_skills", items: [], hiddenCount: 0 };
  }
  const all = breakdown.skills
    .filter((s) => s.state === "absent" || s.state === "listed")
    .map((skill): MatchSuggestion => {
      const kind: SuggestionKind = skill.state === "absent" ? "add_skill" : "describe_skill";
      return {
        kind,
        list: skill.list,
        key: skill.key,
        name: skill.name,
        quote: skill.quote,
        text: suggestionText(kind, skill.name),
        estimate: estimateFor(input, skill),
      };
    })
    .sort(bySuggestionOrder);
  return {
    unavailable: null,
    items: all.slice(0, MAX_SUGGESTIONS),
    hiddenCount: Math.max(0, all.length - MAX_SUGGESTIONS),
  };
}
