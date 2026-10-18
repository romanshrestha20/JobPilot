import type { DraftSource, Fact, ModelInput } from "./model-input";
import { sentSkills } from "./model-input";
import {
  type CoverContent,
  type CoverOutput,
  type CvContent,
  type CvOutput,
  DRAFT_SCHEMA_VERSION,
} from "./output";
import { COVER_CLOSING, coverGreeting } from "./render";

/**
 * Deterministic checks on what the model wrote (docs/security.md, "Job drafts"). Valid JSON is
 * not accepted as true: every item must cite facts that exist, name only skills the candidate
 * has, state only years a cited fact states, introduce no numbers, and be made mostly of words
 * that come from the cited facts and the job. An item that fails any check is dropped.
 *
 * What this cannot do: prove that a sentence is true. A model can still phrase an unsupported
 * soft claim in words that pass. The draft is labelled AI-assisted for that reason.
 */

export type GroundingContext = {
  facts: Map<string, string>;
  /** Canonical keys of every skill the candidate listed. */
  candidateSkillKeys: Set<string>;
  /**
   * The job's title and company. They may be written out as the name of the role being applied
   * for; they are never evidence about the candidate, and no other job wording counts.
   */
  jobPhrases: string[];
  findSkillKeys: (text: string) => string[];
};

export function buildGroundingContext(
  input: ModelInput,
  source: DraftSource,
  findSkillKeys: (text: string) => string[],
): GroundingContext {
  return {
    facts: new Map(input.facts.map((fact: Fact) => [fact.id, fact.text])),
    candidateSkillKeys: new Set(source.profile.skills.map((skill) => skill.key)),
    jobPhrases: [input.job.title, input.job.company].filter((phrase) => phrase.trim() !== ""),
    findSkillKeys,
  };
}

export type Rejection =
  | "no_cite"
  | "unknown_cite"
  | "no_evidence_cite"
  | "forbidden_content"
  | "unsupported_skill"
  | "unsupported_claim"
  | "years_mismatch"
  | "unsupported_number"
  | "not_grounded";

type Item = { text: string; cites: string[] };

/** How much of an item's wording must come from the cited facts and the job. */
export const OVERLAP_THRESHOLDS = { summary: 0.5, bullet: 0.6, paragraph: 0.4 } as const;

// Words that carry no claim. Without them, ordinary sentences could never pass the overlap check.
const FILLER = new Set(
  (
    "about above after also among and are because been before being between both but can could " +
    "each from have having into more most much only other over our out same some such than that " +
    "the their them then there these they this those through under until upon very was were what " +
    "when where which while who whom why will with within without would you your yours " +
    "role position opportunity company work working worked works candidate " +
    "experience skills skill " +
    "interested excited eager keen motivated confident looking forward contribute contributing " +
    "contribution bring bringing help helping support supporting apply applying application " +
    "discuss further thank thanks consideration time well good great best based using used " +
    "use make made makes building built build develop developing developed " +
    "across including include includes particularly especially highly like many new " +
    "years year seeking hiring dear sincerely regards hello"
  ).split(/\s+/u),
);

// Words that assert something about the candidate beyond the skills they list. Each group is a
// family of near-synonyms; a generated text may use one only if a cited fact, which the candidate
// wrote, uses the same family. The job description's wording never counts as that support.
const w = (alternatives: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "giu");

const CLAIM_FAMILIES: { name: string; pattern: RegExp }[] = [
  { name: "lead", pattern: w("lead|leads|leading|led|leader|leaders|leadership") },
  { name: "manage", pattern: w("manag\\w+|supervis\\w+|overs(?:aw|ee|ees|eeing|een)") },
  { name: "direct", pattern: w("direct(?:ed|ing|or|ors)|head(?:ed|ing)?|head of") },
  {
    name: "drive",
    pattern: w("spearhead\\w*|pioneer\\w*|champion(?:ed|ing)?|drove|driven|initiat(?:ed|ive)"),
  },
  { name: "mentor", pattern: w("mentor\\w*|coach\\w*") },
  {
    name: "own",
    pattern: w("own|owns|owned|owning|ownership|owner|owners|responsib\\w+|accountab\\w+"),
  },
  { name: "found", pattern: w("founded|founder|founders|co-?founder|co-?founded") },
  {
    name: "award",
    pattern: w(
      "award\\w*|won|win|wins|winner|winners|winning|prize\\w*|honou?r\\w*|recogni[sz]\\w+|promot(?:ed|ion|ions)|top performers?|record-breaking|achiev\\w+|accomplish\\w+|exceed\\w*|outperform\\w*",
    ),
  },
  {
    name: "improve",
    pattern: w(
      "increas\\w+|reduc\\w+|improv\\w+|boost\\w*|grew|grow|grown|growth|sav(?:e|ed|es|ing|ings)|doubl\\w+|tripl\\w+|halv\\w+|cut|cutting|accelerat\\w+|streamlin\\w+|transform\\w+|scal(?:ed|ing)",
    ),
  },
  {
    name: "degree",
    pattern: w(
      "degrees?|bachelors?|bachelor's|masters?|master's|msc|bsc|mba|ph\\.?d|doctor\\w*|diplomas?",
    ),
  },
  { name: "certification", pattern: w("certif\\w+|licen[sc]\\w+|accredit\\w+") },
  {
    name: "school",
    pattern: w("graduat\\w+|universit\\w+|colleges?|institutes?|alumn\\w+|scholar\\w*"),
  },
  {
    name: "publication",
    pattern: w("patent\\w*|publish\\w+|publication\\w*|keynote|speakers?|speaking|authored|author"),
  },
  {
    name: "seniority",
    pattern: w(
      "senior|staff|principal|director|vp|cto|ceo|chief|veteran|seasoned|expert|experts|expertise|specialist|specialists|architect|architects|architected",
    ),
  },
  { name: "duration", pattern: w("decades?|months?|lifetime") },
  { name: "proportion", pattern: w("percent|half|quarter") },
];

/** The claim families a text uses. */
export function claimFamilies(text: string): Set<string> {
  const found = new Set<string>();
  for (const { name, pattern } of CLAIM_FAMILIES) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) found.add(name);
  }
  if (text.includes("%")) found.add("proportion");
  return found;
}

// Spelled-out quantities other than years ("five engineers", "millions of users"). "one" is left
// out because it is ordinary English ("one of").
const QUANTITY_WORDS: Record<string, number | null> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  dozen: 12,
  dozens: null,
  hundred: 100,
  hundreds: null,
  thousand: 1000,
  thousands: null,
  million: 1_000_000,
  millions: null,
  billion: 1_000_000_000,
  billions: null,
  twice: 2,
  thrice: 3,
};

/**
 * Takes the job's title and company out of a text, where they are written out exactly, so naming
 * the role is not read as a claim. Returns the rest and, for the wording check, how many times
 * each word occurred inside those names (they are neutral there: neither evidence nor a claim).
 */
function withoutJobPhrases(
  text: string,
  phrases: string[],
): { body: string; named: Map<string, number> } {
  let body = text;
  const named = new Map<string, number>();
  for (const phrase of phrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\s+/gu, "\\s+");
    body = body.replace(new RegExp(escaped, "giu"), (match) => {
      for (const word of words(match)) named.set(word, (named.get(word) ?? 0) + 1);
      return " ";
    });
  }
  return { body, named };
}

const WORD = /[\p{L}\p{N}]+/gu;
const stem = (word: string) => (word.length > 5 ? word.slice(0, 5) : word);

function words(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
};

const YEARS_PHRASE = new RegExp(
  `(?<![\\p{L}\\p{N}])(\\d{1,2}|${Object.keys(WORD_NUMBERS).join("|")})\\+?[\\s-]*(?:years?|yrs?)(?![\\p{L}])`,
  "giu",
);

/** Every "N years" number in a text, with spelled-out numbers converted. */
export function yearNumbers(text: string): number[] {
  return [...text.matchAll(YEARS_PHRASE)].map((match) => {
    const raw = match[1].toLowerCase();
    return WORD_NUMBERS[raw] ?? Number(raw);
  });
}

const FORBIDDEN = /[[\]]|https?:\/\/|www\.|@| /iu;

/** Digit runs in a text, ignoring those that are part of an "N years" phrase. */
function otherNumbers(text: string): string[] {
  const withoutYears = text.replace(YEARS_PHRASE, " ");
  return withoutYears.match(/\d+(?:[.,]\d+)*/gu) ?? [];
}

export function checkItem(
  item: Item,
  ctx: GroundingContext,
  options: { threshold: number; requireEvidence?: boolean },
): { ok: true } | { ok: false; reason: Rejection } {
  if (item.cites.length === 0) return { ok: false, reason: "no_cite" };
  const citedTexts: string[] = [];
  for (const id of item.cites) {
    const fact = ctx.facts.get(id);
    if (fact === undefined) return { ok: false, reason: "unknown_cite" };
    citedTexts.push(fact);
  }
  if (options.requireEvidence && !item.cites.some((id) => id.startsWith("evidence:"))) {
    return { ok: false, reason: "no_evidence_cite" };
  }
  if (FORBIDDEN.test(item.text)) return { ok: false, reason: "forbidden_content" };

  const cited = citedTexts.join("\n");
  // The role may be named; nothing else of the job's wording is treated as the candidate's.
  const { body, named } = withoutJobPhrases(item.text, ctx.jobPhrases);

  // Skills: those the candidate has, or that the cited text itself names.
  const namedInCited = new Set(ctx.findSkillKeys(cited));
  for (const key of ctx.findSkillKeys(body)) {
    if (!ctx.candidateSkillKeys.has(key) && !namedInCited.has(key)) {
      return { ok: false, reason: "unsupported_skill" };
    }
  }

  // Claims about responsibility, leadership, achievements, qualifications, seniority and
  // durations: each family used must be used by a cited fact, which the candidate wrote.
  const supportedFamilies = claimFamilies(cited);
  for (const family of claimFamilies(body)) {
    if (!supportedFamilies.has(family)) return { ok: false, reason: "unsupported_claim" };
  }

  // Years: only a number a cited fact states.
  const statedYears = new Set(yearNumbers(cited));
  if (yearNumbers(body).some((years) => !statedYears.has(years))) {
    return { ok: false, reason: "years_mismatch" };
  }

  // Other numbers (counts, metrics, percentages), digits or spelled out: only if a cited fact
  // has them. The job's numbers are not the candidate's.
  const knownNumbers = new Set(otherNumbers(cited));
  if (otherNumbers(body).some((value) => !knownNumbers.has(value))) {
    return { ok: false, reason: "unsupported_number" };
  }
  const citedWords = new Set(words(cited));
  for (const word of words(body.replace(YEARS_PHRASE, " "))) {
    if (!(word in QUANTITY_WORDS)) continue;
    const digits = QUANTITY_WORDS[word];
    if (!citedWords.has(word) && !(digits !== null && citedWords.has(String(digits)))) {
      return { ok: false, reason: "unsupported_number" };
    }
  }

  // Wording: most content words must come from the cited facts. Words that only the job
  // description supplies (requirement names, its phrasing) do not count. A word inside the
  // role's exact name is neutral unless the candidate also wrote it, in which case it counts.
  const supplied = new Set(words(cited).map(stem));
  const content: string[] = [];
  for (const word of words(item.text)) {
    if (word.length < 4 || /^\p{N}+$/u.test(word) || FILLER.has(word)) continue;
    const inName = named.get(word) ?? 0;
    if (inName > 0 && !supplied.has(stem(word))) {
      named.set(word, inName - 1);
      continue;
    }
    content.push(word);
  }
  if (content.length > 0) {
    const grounded = content.filter((word) => supplied.has(stem(word))).length;
    if (grounded / content.length < options.threshold) return { ok: false, reason: "not_grounded" };
  }
  return { ok: true };
}

export type GroundedCv = { content: CvContent; dropped: number };
export type GroundedCover = { content: CoverContent; dropped: number };

const dedupe = (cites: string[]) => [...new Set(cites)];

/**
 * CV: the summary is required; a summary that fails makes the whole draft fail. Bullets that fail
 * are dropped. The skill list is the candidate's own skills in relevance order, written by code.
 */
export function groundCv(
  output: CvOutput,
  ctx: GroundingContext,
  source: DraftSource,
): GroundedCv | null {
  if (!checkItem(output.summary, ctx, { threshold: OVERLAP_THRESHOLDS.summary }).ok) return null;

  const seen = new Set<string>();
  const bullets: CvContent["bullets"] = [];
  let dropped = 0;
  for (const bullet of output.bullets) {
    const key = bullet.text.toLowerCase();
    const ok =
      !seen.has(key) &&
      checkItem(bullet, ctx, { threshold: OVERLAP_THRESHOLDS.bullet, requireEvidence: true }).ok;
    if (!ok) {
      dropped += 1;
      continue;
    }
    seen.add(key);
    bullets.push({ text: bullet.text, cites: dedupe(bullet.cites) });
  }

  // Every skill the candidate listed, relevance first. Skills beyond those sent follow in order.
  const sent = sentSkills(source).map((skill) => skill.name);
  const rest = source.profile.skills.map((skill) => skill.name).filter((n) => !sent.includes(n));
  return {
    content: {
      schemaVersion: DRAFT_SCHEMA_VERSION,
      kind: "cv_tailoring",
      summary: { text: output.summary.text, cites: dedupe(output.summary.cites) },
      skills: [...sent, ...rest],
      bullets,
    },
    dropped,
  };
}

/** Cover letter: paragraphs that fail are dropped; at least one must remain. */
export function groundCover(
  output: CoverOutput,
  ctx: GroundingContext,
  company: string,
): GroundedCover | null {
  const paragraphs: CoverContent["paragraphs"] = [];
  let dropped = 0;
  for (const paragraph of output.paragraphs) {
    if (checkItem(paragraph, ctx, { threshold: OVERLAP_THRESHOLDS.paragraph }).ok) {
      paragraphs.push({ text: paragraph.text, cites: dedupe(paragraph.cites) });
    } else {
      dropped += 1;
    }
  }
  if (paragraphs.length === 0) return null;
  return {
    content: {
      schemaVersion: DRAFT_SCHEMA_VERSION,
      kind: "cover_letter",
      greeting: coverGreeting(company),
      paragraphs,
      closing: COVER_CLOSING,
    },
    dropped,
  };
}
