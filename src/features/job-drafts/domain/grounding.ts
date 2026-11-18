import type { DraftSource, Fact, ModelInput } from "./model-input";
import { sentSkills } from "./model-input";
import {
  type CoverContent,
  type CoverOutput,
  type CvContent,
  type CvOutput,
  DRAFT_SCHEMA_VERSION,
  OUTPUT_LIMITS,
} from "./output";
import { COVER_CLOSING, coverGreeting } from "./render";

/**
 * Deterministic checks on what the model wrote (docs/security.md, "Job drafts"). Valid JSON is
 * not accepted as true: every item must cite facts that exist and is dropped unless
 *
 * - it names only skills the candidate has;
 * - each claim word (leadership, ownership, achievements, qualifications, seniority, ...) is
 *   asserted by a cited fact that also contains what the claim is about, and a claim word in a
 *   cited fact under a denial or a wish ("no leadership yet", "want to lead") does not count;
 * - vague lengths of experience are matched by a comparably vague cited statement, and each
 *   "N years" is stated by the right cited fact (total years versus a skill's years);
 * - other numbers appear in a cited fact;
 * - every name it writes inside a sentence (an employer, school, certificate, award, month) is
 *   written in a cited fact or is a skill name (the job's exact title and company are neutral);
 * - most of its content words come from the cited facts. The job description is never evidence
 *   about the candidate: only the job's exact title and company may be written out, as a name.
 *
 * An item that fails any check is dropped.
 *
 * What this cannot do: prove that a sentence is true. It reads words, not meaning, and its word
 * lists and window rules are heuristics with known gaps (docs/security.md, "What this cannot
 * do"). The draft is labelled AI-assisted for that reason.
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
  | "unsupported_name"
  | "unlinked_skill"
  | "not_grounded";

type Item = { text: string; cites: string[] };

/** How much of an item's wording must come from the cited facts and the job. */
export const OVERLAP_THRESHOLDS = { summary: 0.5, bullet: 0.6, paragraph: 0.5 } as const;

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
  {
    name: "lead",
    // "ran the team" and "running a department" assert leadership; "ran tests" does not, so the
    // verb counts only with an organisational object.
    pattern: w(
      `lead|leads|leading|led|leader|leaders|leadership|(?:run|runs|ran|running)\\s+(?:(?:the|a|an|our|my|his|her|its|their)\\s+)?(?:(?!(?:for|in|on|at|with|to|of|by|from|and|or)\\s)[\\p{L}-]+\\s+){0,2}(?:team|teams|department|departments|group|groups|squad|squads|organi[sz]ation|company|business|office|operations|practice|unit|function)`,
    ),
  },
  { name: "manage", pattern: w("manag\\w+|supervis\\w+|overs(?:aw|ee|ees|eeing|een)") },
  { name: "direct", pattern: w("direct(?:ed|ing|or|ors)|head(?:ed|ing)?|head of") },
  {
    name: "drive",
    pattern: w("spearhead\\w*|pioneer\\w*|champion(?:ed|ing)?|drove|driven|initiat(?:ed|ive)"),
  },
  { name: "mentor", pattern: w("mentor\\w*|coach\\w*") },
  {
    name: "own",
    pattern: w(
      "own|owns|owned|owning|ownership|owner|owners|responsib\\w+|accountab\\w+|in charge of|charge of|tasked with|entrusted with|took over|taken over|took charge|taking charge",
    ),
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
      "increas\\w+|reduc\\w+|improv\\w+|boost\\w*|grew|grow|grows|grown|growth|sav(?:e|ed|es|ing|ings)|doubl\\w+|tripl\\w+|halv\\w+|cut|cutting|accelerat\\w+|streamlin\\w+|transform\\w+|scal(?:ed|ing)|enhanc\\w+|optimi[sz]\\w+",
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
  // Building or staffing a team. "built REST APIs" is not matched; "built the team" is. Every
  // tense counts: "who grows small teams" and "builds the team" claim as much as "grew" and "built".
  {
    name: "staffing",
    pattern: w(
      `hired|hire|hires|recruit(?:ed|ing|s)?|onboard(?:ed|ing)|(?:grew|grow|grows|growing|built|build|builds|building|expanded|expand|expands|expanding|scaled|scales|scaling|assembled|assembles|formed|forms)\\s+(?:(?:the|a|an|our|my|his|her|its|their)\\s+)?(?:(?!(?:for|in|on|at|with|to|of|by|from|and|or)\\s)[\\p{L}-]+\\s+){0,2}(?:team|teams|department|group|squad|organi[sz]ation|company|business|practice)`,
    ),
  },
  // Delivering, launching and shipping assert an outcome, not just activity.
  {
    name: "deliver",
    pattern: w(
      "deliver(?:ed|ing|s|y)?|launch(?:ed|ing|es)?|shipp(?:ed|ing)|ships?|released|rolled out|went live|brought to market",
    ),
  },
  // Quality and track-record assertions that no listed fact can have "proved".
  {
    name: "assurance",
    pattern: w(
      "success(?:es|ful|fully)?|proven|track record|instrumental|pivotal|key role|key to|played an? (?:key|major|central|leading|critical) role|consistently|exceptional|outstanding|excellent|extensive|world-class|best-in-class|" +
        // Praise and outcomes a model adds to plain facts (measured on real drafts, docs/ai-eval.md).
        "robust|scalable|efficient(?:ly)?|efficiency|comprehensive|seamless(?:ly)?|high-quality|timely|in-depth|deep understanding|(?:strong|solid) (?:background|foundation|understanding|command|knowledge)",
    ),
  },
];

// A claim is a use of a word from a family above, at a position in the text.
type ClaimUse = { family: string; start: number; end: number };

/** Where each claim word occurs in a text. */
export function claimUses(text: string): ClaimUse[] {
  const uses: ClaimUse[] = [];
  for (const { name, pattern } of CLAIM_FAMILIES) {
    for (const match of text.matchAll(pattern)) {
      uses.push({ family: name, start: match.index, end: match.index + match[0].length });
    }
  }
  for (let at = text.indexOf("%"); at !== -1; at = text.indexOf("%", at + 1)) {
    uses.push({ family: "proportion", start: at, end: at + 1 });
  }
  return uses;
}

/** The claim families a text uses. */
export function claimFamilies(text: string): Set<string> {
  return new Set(claimUses(text).map((use) => use.family));
}

// A clause ends at punctuation or a contrast word. Negation and the object of a claim are read
// inside one clause, so "Led a team, but no formal management" is two clauses.
const CLAUSE_BREAK =
  /[.;:!?,\n]|(?<![\p{L}\p{N}])(?:but|however|although|though|yet)(?![\p{L}\p{N}])/giu;

function clauseRange(text: string, at: number): { start: number; end: number } {
  let start = 0;
  let end = text.length;
  for (const match of text.matchAll(CLAUSE_BREAK)) {
    const from = match.index;
    const to = from + match[0].length;
    if (to <= at) start = to;
    else if (from >= at) {
      end = from;
      break;
    }
  }
  return { start, end };
}

// Words that turn a claim word into something the candidate does NOT assert: a denial or a wish.
const NEGATION =
  /(?<![\p{L}\p{N}])(?:no|not|never|without|none|neither|nor|aspir\w*|hopes?|hoping|hoped|wants?|wanted|wish\w*|eager to|keen to|looking to|plans? to|planning to|would like|yet to|trying to|learning to|aims? to|aiming to|ambitions?|dreams?)(?![\p{L}\p{N}])|n['\u2019]t(?![\p{L}])/iu;

/**
 * The claims a text actually asserts. In a cited fact, a claim word after a negation or an
 * aspiration in the same clause ("no leadership experience yet", "want to lead a team",
 * "aspiring team lead") is not an assertion, so it cannot support anything.
 */
function assertedUses(text: string): ClaimUse[] {
  return claimUses(text).filter((use) => {
    const { start } = clauseRange(text, use.start);
    return !NEGATION.test(text.slice(start, use.start));
  });
}

// Where an object ends: these words start a new clause of their own.
const OBJECT_STOP = new Set(
  "and but while which who whose whom that where when because so then also".split(" "),
);
const isCount = (word: string) =>
  Object.hasOwn(QUANTITY_WORDS, word) || Object.hasOwn(WORD_NUMBERS, word);

/**
 * What a claim is about: the next few content words in its clause ("led the company's
 * engineering organisation" is about the company's engineering organisation). Counts are
 * left to the number checks.
 */
function objectStems(text: string, use: ClaimUse): string[] {
  const { end } = clauseRange(text, use.end);
  const stems: string[] = [];
  for (const word of words(text.slice(use.end, end))) {
    if (OBJECT_STOP.has(word)) break;
    if (word.length < 4 || /^\p{N}+$/u.test(word) || FILLER.has(word) || isCount(word)) continue;
    stems.push(stem(word));
    if (stems.length === 3) break;
  }
  return stems;
}

// Families whose "object" is a number or a period, which their own checks cover.
const NO_OBJECT_CHECK = new Set(["proportion", "duration"]);

/**
 * A claim in the generated text is supported when a cited fact asserts the same family AND that
 * same fact contains the words the claim is about. Family alone is too coarse: "led code
 * reviews" must not license "led the engineering organisation".
 */
function claimSupported(use: ClaimUse, body: string, citedFacts: string[]): boolean {
  const needed = NO_OBJECT_CHECK.has(use.family) ? [] : objectStems(body, use);
  return citedFacts.some((fact) => {
    if (!assertedUses(fact).some((asserted) => asserted.family === use.family)) return false;
    const have = new Set(words(fact).map(stem));
    return needed.every((stemmed) => have.has(stemmed));
  });
}

// "Several years", "many years", "for years", "years of experience" without a number say that
// the candidate has long experience without saying how long. Numbered phrases are handled by
// the years check, so they are removed first.
const VAGUE_QUALIFIED =
  /(?<![\p{L}\p{N}])(?:several|many|multiple|numerous|countless|a few|a number of|various|plenty of)(?:\s+[\p{L}-]+){0,2}?\s+(?:years|yrs|decades|months)(?![\p{L}])/iu;
const BARE_YEARS = /(?<![\p{L}\p{N}])(?:years|yrs)(?![\p{L}])/iu;

function hasVagueDuration(text: string): boolean {
  const rest = text.replace(YEARS_PHRASE, " ");
  return VAGUE_QUALIFIED.test(rest) || BARE_YEARS.test(rest);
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
export function withoutJobPhrases(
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

/**
 * Digit runs in a text, ignoring those that are part of an "N years" phrase. Thousands separators
 * are removed, so "40,000" and "40000" are the same number; "1,5" is left as written.
 */
function otherNumbers(text: string): string[] {
  const withoutYears = text.replace(YEARS_PHRASE, " ");
  return (withoutYears.match(/\d+(?:[.,]\d+)*/gu) ?? []).map((value) =>
    /^\d{1,3}(?:,\d{3})+$/u.test(value) ? value.replaceAll(",", "") : value,
  );
}

// Skill levels as the profile stores them, plus "basic" as a way of writing the lowest.
const LEVEL_RANK: Record<string, number> = {
  basic: 0,
  beginner: 0,
  intermediate: 1,
  // Not levels a candidate can pick, but they claim more than "beginner".
  proficient: 1,
  proficiency: 1,
  skilled: 1,
  advanced: 2,
  expert: 3,
};
const LEVEL_WORD =
  /(?<![\p{L}\p{N}])(?:basic|beginner|intermediate|advanced|expert|proficient|proficiency|skilled)(?![\p{L}\p{N}])/giu;
// Where a level word stops applying: the end of a sentence or a new clause about something else
// ("advanced skills in Elasticsearch, and I wrote the indexing service in Java").
const LEVEL_SCOPE_END =
  /[.;!?]|(?<![\p{L}\p{N}])(?:I|having|which|where|who|while|but|whereas)(?![\p{L}\p{N}])/u;

// A list goes on after a comma, "and" or "or" only while the next part is just more skill names
// ("in AWS, Terraform and Kubernetes"); "…, starting out with TypeScript" is a new phrase.
const LIST_SEPARATOR = /,|(?<![\p{L}\p{N}])(?:and|or)(?![\p{L}\p{N}])/giu;
const LIST_WORDS = new Set(
  "skill skills knowledge experience proficiency in with of the as well both also".split(" "),
);

/** The candidate's skills from the skill facts: names, and key to the rank of their level. */
function skillLevels(ctx: GroundingContext): { names: string[]; levels: Map<string, number> } {
  const names: string[] = [];
  const levels = new Map<string, number>();
  for (const [id, text] of ctx.facts) {
    if (!id.startsWith("skill:")) continue;
    const name = text.split(",")[0].trim();
    names.push(name.toLowerCase());
    const level = /level: (\p{L}+)/u.exec(text)?.[1].toLowerCase();
    if (level === undefined || !Object.hasOwn(LEVEL_RANK, level)) continue;
    for (const key of ctx.findSkillKeys(name)) levels.set(key, LEVEL_RANK[level]);
  }
  return { names, levels };
}

/** What a level word describes: the phrase right after it and a list of skill names that follows. */
function levelScope(text: string, names: string[]): string {
  const stop = LEVEL_SCOPE_END.exec(text);
  const [first, ...rest] = (stop ? text.slice(0, stop.index) : text).split(LIST_SEPARATOR);
  const kept = [first];
  for (const part of rest) {
    let other = part.toLowerCase();
    for (const name of names) other = other.replaceAll(name, " ");
    if (words(other).some((word) => !LIST_WORDS.has(word))) break;
    kept.push(part);
  }
  return kept.join(",");
}

/**
 * Whether the text gives a skill a higher level than the candidate did ("advanced skills in
 * Kubernetes" for an intermediate Kubernetes). A level word applies to the phrase after it and a
 * list of skill names that continues it, up to the next level word or the end of its clause. A lower
 * level than the profile's is not rejected: it understates, it does not invent.
 */
function overstatesLevel(body: string, ctx: GroundingContext): boolean {
  const matches = [...body.matchAll(LEVEL_WORD)];
  if (matches.length === 0) return false;
  const { names, levels } = skillLevels(ctx);
  return matches.some((match, i) => {
    const after = body.slice(match.index + match[0].length, matches[i + 1]?.index ?? body.length);
    const claimed = LEVEL_RANK[match[0].toLowerCase()];
    return ctx
      .findSkillKeys(levelScope(after, names))
      .some((key) => (levels.get(key) ?? Infinity) < claimed);
  });
}

/** Whether every "N years" in `body` is stated by a cited fact in a place that supports it. */
function yearsSupported(body: string, cites: string[], facts: Map<string, string>): boolean {
  const total = new Set<number>();
  const free = new Set<number>();
  const skills: { name: string; years: number[] }[] = [];
  for (const id of cites) {
    const text = facts.get(id) ?? "";
    if (id === "years") yearNumbers(text).forEach((n) => total.add(n));
    else if (id.startsWith("skill:")) {
      skills.push({ name: text.split(",")[0].trim().toLowerCase(), years: yearNumbers(text) });
    } else yearNumbers(text).forEach((n) => free.add(n));
  }
  for (const match of body.matchAll(YEARS_PHRASE)) {
    const raw = match[1].toLowerCase();
    const years = Object.hasOwn(WORD_NUMBERS, raw) ? WORD_NUMBERS[raw] : Number(raw);
    if (total.has(years) || free.has(years)) continue;
    const { start, end } = clauseRange(body, match.index);
    const clause = body.slice(start, end).toLowerCase();
    const named = skills.some(
      (skill) => skill.name !== "" && skill.years.includes(years) && clause.includes(skill.name),
    );
    if (!named) return false;
  }
  return true;
}

// A word that starts with a capital letter. Inside a sentence it is usually a name.
const CAPITALISED = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*/gu;
// Generic technical terms written in capitals that name a kind of thing, not an employer,
// school, certificate or award. Kept short and explicit: anything else must be in a cited fact.
const GENERIC_TERMS = new Set(
  (
    "api apis rest http https json xml yaml csv ui ux ci cd sdk sdks cli orm crud etl qa " +
    "saas b2b b2c url urls"
  ).split(" "),
);
// Only whitespace since the start of the text or the end of a sentence: an ordinary capital.
const AT_SENTENCE_START = /(?:^|[.!?]["'”’)]*\s)\s*$/u;

/**
 * Whether the text names something (an employer, a school, a certificate, an award, a month)
 * that the cited facts do not write. The overlap check cannot catch "Worked at Stripe on the
 * payments service": one invented word among grounded ones stays above the threshold. A capital
 * at the start of a sentence, the pronoun "I", and skill names are not names here: the skill
 * check already decides whether a skill may be named. The job's exact title and company were
 * taken out of `body` before this runs; a single word of them ("Acme" from "Acme Oy") is not
 * allowed on its own, so it cannot turn into a former employer.
 */
function hasUnsupportedName(body: string, cited: string, ctx: GroundingContext): boolean {
  const known = new Set([...words(cited), ...[...ctx.candidateSkillKeys].flatMap(words)]);
  for (const match of body.matchAll(CAPITALISED)) {
    const name = match[0];
    const lower = name.toLowerCase();
    if (name === "I" || known.has(lower) || GENERIC_TERMS.has(lower)) continue;
    if (AT_SENTENCE_START.test(body.slice(0, match.index))) continue;
    if (ctx.findSkillKeys(name).length > 0) continue;
    return true;
  }
  return false;
}

/** Ids of facts that describe a piece of the candidate's work, or the role or project it was in. */
const isWorkEvidence = (id: string) => id.startsWith("evidence:");
const isEntry = (id: string) => id.startsWith("role:") || id.startsWith("project:");

/**
 * The skills one fact ties to a piece of work: skills written in it; for a skill's own evidence
 * (`evidence:N`) that skill; for a role's or project's evidence (`evidence:role:N`) the skills
 * linked to that entry; for a role or project fact its linked skills. A `skill:` fact alone says
 * the candidate has a skill, not that they used it in a piece of work, so it ties nothing.
 */
function skillsTiedBy(id: string, ctx: GroundingContext): string[] {
  if (!isWorkEvidence(id) && !isEntry(id)) return [];
  const keys = ctx.findSkillKeys(ctx.facts.get(id) ?? "");
  const own = /^evidence:(\d+)$/.exec(id);
  const skillText = own ? ctx.facts.get(`skill:${own[1]}`) : undefined;
  if (skillText) keys.push(...ctx.findSkillKeys(skillText.split(",")[0]));
  const entry = /^evidence:((?:role|project):\d+)$/.exec(id);
  const entryText = entry ? ctx.facts.get(entry[1]) : undefined;
  if (entryText) keys.push(...ctx.findSkillKeys(entryText));
  return keys;
}

const contentStems = (text: string, exclude: Set<string>) =>
  words(text)
    .filter((word) => word.length >= 4 && !FILLER.has(word))
    .map(stem)
    .filter((word) => !exclude.has(word));

// Where a statement about one thing ends: punctuation (a full stop only before a space, so
// "Node.js" stays one word), a contrast word, or a new "I" subject ("I have TypeScript skills, and
// I designed the schemas" says two things).
const WORK_CLAUSE_BREAK =
  /[;:!?,\n]|\.(?=\s|$)|(?<![\p{L}\p{N}])(?:but|however|although|though|yet|I)(?![\p{L}\p{N}])/giu;

/**
 * Whether the text attaches a skill to a piece of cited work that the candidate's facts do not
 * tie it to. A clause attaches a skill to the work when it also uses that work's own words ("Built
 * the booking API with GraphQL"); a clause that only states a skill ("I have skills in TypeScript")
 * does not. The tie may come from a cited fact or from any of the candidate's evidence about the
 * same work (their Angular evidence ties Angular to "the admin console" even when only the
 * TypeScript evidence is cited). A clause that is only more skill names continues the clause
 * before it, so a list after a comma ("in React, GraphQL and Node") stays attached.
 */
function attachesUntiedSkill(body: string, cites: string[], ctx: GroundingContext): boolean {
  const skillWords = new Set([...ctx.candidateSkillKeys].flatMap((key) => words(key)).map(stem));
  const evidenceIds = [...ctx.facts.keys()].filter(isWorkEvidence);
  const stemsOf = new Map(
    evidenceIds.map((id) => [id, new Set(contentStems(ctx.facts.get(id) ?? "", skillWords))]),
  );
  const citedWork = new Set(cites.filter(isWorkEvidence).flatMap((id) => [...stemsOf.get(id)!]));
  const citedTies = new Set(cites.flatMap((id) => skillsTiedBy(id, ctx)));

  const clauses: string[] = [];
  for (const part of body.split(WORK_CLAUSE_BREAK)) {
    const keys = ctx.findSkillKeys(part);
    let rest = part.toLowerCase();
    for (const key of keys) rest = rest.replaceAll(key, " ");
    const onlySkills =
      keys.length > 0 &&
      words(rest).every((word) => LIST_WORDS.has(word) || word === "and" || word === "or");
    if (onlySkills && clauses.length > 0) clauses[clauses.length - 1] += ` ${part}`;
    else clauses.push(part);
  }
  return clauses.some((clause) => {
    const stems = new Set(contentStems(clause, skillWords));
    if (![...stems].some((word) => citedWork.has(word))) return false;
    const tied = new Set(citedTies);
    for (const id of evidenceIds) {
      // Two shared words: one ("service") says nothing about whether it is the same work.
      if ([...stemsOf.get(id)!].filter((word) => stems.has(word)).length >= 2) {
        skillsTiedBy(id, ctx).forEach((key) => tied.add(key));
      }
    }
    return ctx.findSkillKeys(clause).some((key) => !tied.has(key));
  });
}

/** The cited ids plus the `role:N` / `project:N` fact of every cited `evidence:role:N` / `evidence:project:N`. */
function withEntryFacts(cites: string[], ctx: GroundingContext): string[] {
  const implied = cites
    .map((id) => /^evidence:((?:role|project):\d+)$/.exec(id)?.[1])
    .filter((id): id is string => id !== undefined && ctx.facts.has(id));
  return [...new Set([...cites, ...implied])];
}

// Words that say what kind of engagement a role was. Next to a cited role they must come from a
// cited fact, so an internship or a volunteer role is never written up as employment.
const EMPLOYMENT_WORDS = new Set(
  "job jobs employed employment employee hired staff position permanent full-time part-time fulltime parttime".split(
    " ",
  ),
);

function claimsUnstatedEmployment(body: string, cites: string[], cited: string): boolean {
  if (!cites.some((id) => id.startsWith("role:"))) return false;
  const hyphenated = body.toLowerCase().match(/\b(?:full|part)-time\b/gu) ?? [];
  return [...words(body), ...hyphenated].some(
    (word) => EMPLOYMENT_WORDS.has(word) && !cited.toLowerCase().includes(word),
  );
}

// FILLER ignores these for the overlap score, but next to a named entry they claim authorship.
const AUTHORSHIP_WORDS = new Set(
  "build building built develop developing developed make made makes contribute contributing contribution contributed".split(
    " ",
  ),
);

// Saying when an entry was restates its months ("since January 2023"); it adds no work.
const ENTRY_TIME_WORDS = new Set(
  "since currently present former formerly previously during".split(" ").map(stem),
);

// The part of a `role:N` / `project:N` fact that names the entry: "Project: Route planner, from …"
// gives "Route planner", "Job: Developer at Acme. Skills used: …" gives "Developer at Acme".
const ENTRY_HEAD = /^[^:]+: (.+?)(?:, (?:from|until) \p{Lu}|\. Skills used:|$)/u;

/** Whether the sentence names this entry: any word of a project's name, a role's whole title or organisation. */
function namesEntry(id: string, body: string, ctx: GroundingContext): boolean {
  const head = ENTRY_HEAD.exec(ctx.facts.get(id) ?? "")?.[1];
  if (!head) return false;
  if (id.startsWith("project:")) {
    const inBody = new Set(contentStems(body, new Set()));
    return contentStems(head, new Set()).some((word) => inBody.has(word));
  }
  const text = body.toLowerCase();
  return head
    .split(" at ")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part.length > 0 && text.includes(part));
}

/**
 * Whether the sentence says what the candidate did in a role or project without citing what they
 * wrote about it. `project:N` and `role:N` only state that the entry exists; a project's
 * `contribution` (`evidence:project:N`) and a role's description are the only source of personal
 * work (ADR 0008). So a sentence naming such an entry may use only words of the facts that are not
 * work evidence: another piece of work's evidence cannot stand in.
 */
function claimsWorkWithoutEvidence(body: string, cites: string[], ctx: GroundingContext): boolean {
  const statedText = cites
    .filter((id) => !isWorkEvidence(id))
    .map((id) => ctx.facts.get(id) ?? "")
    .join(" ");
  const stated = new Set(contentStems(statedText, new Set()));
  const statedWords = new Set(words(statedText));
  const addsWords =
    contentStems(body, ENTRY_TIME_WORDS).some((word) => !stated.has(word)) ||
    words(body).some((word) => AUTHORSHIP_WORDS.has(word) && !statedWords.has(word));
  if (!addsWords) return false;
  // A project the sentence does not cite counts when its whole name is written ("create a club
  // newsletter site"); the name rule misses it in lower case. Roles are left to that rule.
  const text = body.toLowerCase();
  return [...ctx.facts.keys()].filter(isEntry).some((id) => {
    if (cites.includes(`evidence:${id}`)) return false;
    if (cites.includes(id)) return namesEntry(id, body, ctx);
    const head = ENTRY_HEAD.exec(ctx.facts.get(id) ?? "")?.[1];
    return id.startsWith("project:") && head !== undefined && text.includes(head.toLowerCase());
  });
}

const PAST_ROLE_WORDS =
  /(?<![\p{L}\p{N}])(?:previous|former|past|prior)\s+(?:role|position|job|employer)(?![\p{L}\p{N}])/iu;

/** "In my previous role at X" when the facts say the candidate is still there. */
function callsCurrentRolePast(body: string, ctx: GroundingContext): boolean {
  if (!PAST_ROLE_WORDS.test(body)) return false;
  return [...ctx.facts.keys()].some(
    (id) =>
      id.startsWith("role:") &&
      (ctx.facts.get(id) ?? "").includes("to present") &&
      namesEntry(id, body, ctx),
  );
}

// "With 1 year of professional experience." has no statement in it.
const EXPERIENCE_FRAGMENT = /^with\s[^,]*\bexperience[.,!?]*$/iu;

export function checkItem(
  item: Item,
  ctx: GroundingContext,
  options: { threshold: number; requireEvidence?: boolean },
): { ok: true } | { ok: false; reason: Rejection } {
  if (item.cites.length === 0) return { ok: false, reason: "no_cite" };
  for (const id of item.cites) {
    if (!ctx.facts.has(id)) return { ok: false, reason: "unknown_cite" };
  }
  // A role's or project's evidence is about that entry, so citing it also brings in the entry's own
  // fact: "Built the booking form during my internship at Lumen Health Clinics" may name the role
  // its evidence belongs to without citing `role:N` separately.
  const cites = withEntryFacts(item.cites, ctx);
  const citedTexts = cites.map((id) => ctx.facts.get(id)!);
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

  // A skill named next to a piece of work must be tied to that work by the candidate (see
  // `skillsTiedToWork`): "Built the booking API with GraphQL" needs GraphQL in the booking work's
  // own facts, not just somewhere in the profile.
  if (cites.some(isWorkEvidence) && attachesUntiedSkill(body, cites, ctx)) {
    return { ok: false, reason: "unlinked_skill" };
  }

  // Claims about responsibility, leadership, achievements, qualifications, seniority and
  // durations. Each one must be asserted (not denied or wished for) by a cited fact, which the
  // candidate wrote, and that fact must contain what the claim is about.
  for (const use of claimUses(body)) {
    if (!claimSupported(use, body, citedTexts)) return { ok: false, reason: "unsupported_claim" };
  }
  // A vague length of experience needs a comparably vague statement in a cited fact.
  if (hasVagueDuration(body) && !hasVagueDuration(cited)) {
    return { ok: false, reason: "unsupported_claim" };
  }
  // Personal work in a named role or project needs that entry's own evidence.
  if (claimsWorkWithoutEvidence(body, cites, ctx) || callsCurrentRolePast(body, ctx)) {
    return { ok: false, reason: "unsupported_claim" };
  }
  if (EXPERIENCE_FRAGMENT.test(item.text.trim())) return { ok: false, reason: "not_grounded" };
  // Employment wording next to a role that does not state it ("my job at" for an internship).
  if (claimsUnstatedEmployment(body, cites, cited)) {
    return { ok: false, reason: "unsupported_claim" };
  }
  // A skill level above the one the candidate gave.
  if (overstatesLevel(body, ctx)) return { ok: false, reason: "unsupported_claim" };

  // Years: each "N years" must be stated by a cited fact in the right place. The `years` fact
  // supports total experience; a skill's own years support only a claim naming that skill in the
  // same clause; the candidate's own sentences (headline, summary, evidence) support what they say.
  if (!yearsSupported(body, cites, ctx.facts)) {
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
    if (!Object.hasOwn(QUANTITY_WORDS, word)) continue;
    const digits = QUANTITY_WORDS[word];
    if (!citedWords.has(word) && !(digits !== null && citedWords.has(String(digits)))) {
      return { ok: false, reason: "unsupported_number" };
    }
  }

  // Names: an employer, school, certificate or award must be written by a cited fact. Checked
  // after the claim and number rules so those keep their more specific reasons.
  if (hasUnsupportedName(body, cited, ctx)) return { ok: false, reason: "unsupported_name" };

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

/**
 * `dropped` counts what was removed: a whole item, or each sentence removed from an item that kept
 * others. `ownSummary` marks a CV whose summary is the candidate's own summary or headline fact,
 * used word for word because the model's summary did not pass.
 */
export type GroundedCv = {
  content: CvContent;
  dropped: number;
  /** Whole items removed (a sentence removed from a kept item is not one). */
  itemsDropped: number;
  ownSummary: boolean;
};
export type GroundedCover = {
  content: CoverContent;
  dropped: number;
  itemsDropped: number;
  /** A paragraph was written by code from the candidate's own facts (`withOwnParagraph`). */
  ownParagraph?: boolean;
};

/** Why an item was dropped: a rule's reason, or a repeat of an item already kept. */
export type DropReason = Rejection | "duplicate";

const dedupe = (cites: string[]) => [...new Set(cites)];

// A sentence ends at ".", "!" or "?" followed by a space and a capital letter, a digit or a quote.
// "Node.js" and "e.g. a" do not end one.
const SENTENCE_BREAK = /(?<=[.!?]["'\u201d\u2019)]?)\s+(?=["'\u201c\u2018(]?[\p{Lu}\p{N}])/u;

export function splitSentences(text: string): string[] {
  return text
    .split(SENTENCE_BREAK)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
}

export type SentenceCheck =
  | { ok: true; text: string; cites: string[]; dropped: Rejection[] }
  | { ok: false; reason: Rejection; dropped: Rejection[] };

/**
 * Checks an item one sentence at a time, each against all the facts the item cites, and keeps the
 * sentences that pass. One invented sentence can no longer pass on the strength of grounded ones
 * around it (the wording share is per sentence), and one bad sentence no longer costs the whole
 * item. Fails when no sentence passes, with the first sentence's reason.
 *
 * A cited id that does not exist is left out, so every sentence must be supported by the real
 * facts the item cites; the invented id supports nothing and is never stored. An item that cites
 * no real fact at all fails as `unknown_cite`.
 */
export function checkSentences(
  item: Item,
  ctx: GroundingContext,
  options: { threshold: number; requireEvidence?: boolean },
): SentenceCheck {
  const cites = item.cites.filter((id) => ctx.facts.has(id));
  if (cites.length === 0 && item.cites.length > 0) {
    return { ok: false, reason: "unknown_cite", dropped: [] };
  }
  const kept: string[] = [];
  const dropped: Rejection[] = [];
  for (const sentence of splitSentences(item.text)) {
    const check = checkItem({ text: sentence, cites }, ctx, options);
    if (check.ok) kept.push(sentence);
    else dropped.push(check.reason);
  }
  if (kept.length === 0) return { ok: false, reason: dropped[0] ?? "not_grounded", dropped };
  return { ok: true, text: kept.join(" "), cites, dropped };
}

/** Normalized words of an item, for spotting the same sentence written twice. */
const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Two items say the same: one's words contain the other's, or they share at least 80%. */
export function sameItem(a: string, b: string): boolean {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (x.size === 0 || y.size === 0) return x.size === y.size;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared += 1;
  return shared === Math.min(x.size, y.size) || shared / Math.max(x.size, y.size) >= 0.8;
}

/** A `role:N` / `project:N` fact as a statement: "IT assistant at …", "Internship as Developer at …". */
function entryStatement(fact: string): string {
  return fact.replace(/^Job: /u, "").replace(/^(Internship|Volunteer role|Role): /u, "$1 as ");
}

/**
 * The candidate's own summary fact, else their headline, as a CV summary: their words, cited, and
 * checked by the same rules. A profile with neither uses its most recent role, else project. Null
 * when there is nothing to use or it would not fit the schema.
 */
function ownSummary(ctx: GroundingContext): CvContent["summary"] | null {
  for (const id of ["summary", "headline", "role:1", "project:1"]) {
    const fact = ctx.facts.get(id);
    if (!fact) continue;
    // Only for a profile with neither a summary nor a headline: the most recent role, else
    // project, as written in its fact ("Job: IT support assistant at …" becomes "IT support
    // assistant at …"; other kinds keep their name: "Internship as Developer intern at …").
    if (id.includes(":") && (ctx.facts.has("summary") || ctx.facts.has("headline"))) break;
    const statement = id.includes(":") ? entryStatement(fact) : fact;
    const text = /[.!?]$/u.test(statement) ? statement : `${statement}.`;
    if (text.length > OUTPUT_LIMITS.summary || /[\p{Cc}\p{Cf}]/u.test(text)) continue;
    const item = { text, cites: [id] };
    if (checkItem(item, ctx, { threshold: OVERLAP_THRESHOLDS.summary }).ok) return item;
  }
  return null;
}

/**
 * CV: the model's summary, sentence by sentence; if none of it passes, the candidate's own summary
 * or headline fact (`ownSummary`), and only if the profile has neither does the draft fail. Bullets
 * that fail are dropped. The skill list is the candidate's own skills in relevance order, written by
 * code. `dropReasons`, when given, receives the reason of every dropped item or sentence (codes only).
 */
export function groundCv(
  output: CvOutput,
  ctx: GroundingContext,
  source: DraftSource,
  dropReasons?: DropReason[],
): GroundedCv | null {
  let dropped = 0;
  let itemsDropped = 0;
  const summaryCheck = checkSentences(output.summary, ctx, {
    threshold: OVERLAP_THRESHOLDS.summary,
  });
  dropReasons?.push(...summaryCheck.dropped);
  let summary: CvContent["summary"] | null;
  if (summaryCheck.ok) {
    summary = { text: summaryCheck.text, cites: dedupe(summaryCheck.cites) };
    dropped += summaryCheck.dropped.length;
  } else {
    summary = ownSummary(ctx);
    dropped += 1;
    itemsDropped += 1;
  }
  if (summary === null) return null;

  const bullets: CvContent["bullets"] = [];
  for (const bullet of output.bullets) {
    const check = checkSentences(bullet, ctx, {
      threshold: OVERLAP_THRESHOLDS.bullet,
      requireEvidence: true,
    });
    dropReasons?.push(...check.dropped);
    if (!check.ok) {
      dropped += 1;
      itemsDropped += 1;
      continue;
    }
    // The same bullet twice, or the summary said again, in other casing or with a word changed.
    if (bullets.some((b) => sameItem(b.text, check.text)) || sameItem(summary.text, check.text)) {
      dropReasons?.push("duplicate");
      dropped += 1;
      itemsDropped += 1;
      continue;
    }
    dropped += check.dropped.length;
    bullets.push({ text: check.text, cites: dedupe(check.cites) });
  }

  // Every skill the candidate listed, relevance first. Skills beyond those sent follow in order.
  const sent = sentSkills(source).map((skill) => skill.name);
  const rest = source.profile.skills.map((skill) => skill.name).filter((n) => !sent.includes(n));
  return {
    content: {
      schemaVersion: DRAFT_SCHEMA_VERSION,
      kind: "cv_tailoring",
      summary,
      skills: [...sent, ...rest],
      bullets,
    },
    dropped,
    itemsDropped,
    ownSummary: !summaryCheck.ok,
  };
}

/** Cover letter: paragraphs are checked sentence by sentence; at least one paragraph must remain. */
export function groundCover(
  output: CoverOutput,
  ctx: GroundingContext,
  company: string,
  dropReasons?: DropReason[],
): GroundedCover | null {
  const paragraphs: CoverContent["paragraphs"] = [];
  let dropped = 0;
  let itemsDropped = 0;
  for (const paragraph of output.paragraphs) {
    const check = checkSentences(paragraph, ctx, { threshold: OVERLAP_THRESHOLDS.paragraph });
    dropReasons?.push(...check.dropped);
    if (check.ok) {
      paragraphs.push({ text: check.text, cites: dedupe(check.cites) });
      dropped += check.dropped.length;
    } else {
      dropped += 1;
      itemsDropped += 1;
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
    itemsDropped,
  };
}

/**
 * Whether a text names one of the candidate's skills outside the job's title and company: "I am
 * applying for the Ruby Developer role" names the role, not the candidate's work.
 */
export function mentionsCandidateSkill(text: string, ctx: GroundingContext): boolean {
  const { body } = withoutJobPhrases(text, ctx.jobPhrases);
  return ctx.findSkillKeys(body).some((key) => ctx.candidateSkillKeys.has(key));
}

/**
 * A letter whose kept paragraphs name none of the candidate's skills says only which role this is
 * (and which languages they speak). Then code writes one paragraph from the candidate's own
 * evidence, the way `ownSummary` does for a CV: the evidence of the (at most two) most relevant
 * skills that have it, word for word. It is inserted as the second paragraph and still has to pass
 * `checkItem`. Unchanged when the letter already names a skill or no skill has evidence: a list of
 * skill names alone is not written as a paragraph.
 */
/** Whether kept text says something the candidate did: at least two words of one piece of evidence. */
function restatesEvidence(text: string, ctx: GroundingContext): boolean {
  const { body } = withoutJobPhrases(text, ctx.jobPhrases);
  const stems = new Set(contentStems(body, new Set()));
  return [...ctx.facts.keys()]
    .filter(isWorkEvidence)
    .some(
      (id) =>
        contentStems(ctx.facts.get(id) ?? "", new Set()).filter((word) => stems.has(word)).length >=
        2,
    );
}

export function withOwnParagraph(
  grounded: GroundedCover,
  ctx: GroundingContext,
  namesCandidateSkill: (text: string) => boolean,
): GroundedCover {
  const { paragraphs } = grounded.content;
  if (paragraphs.some((p) => restatesEvidence(p.text, ctx))) return grounded;
  if (paragraphs.length >= OUTPUT_LIMITS.paragraphs) return grounded;

  const ids = [...ctx.facts.keys()];
  // The candidate's evidence, word for word: a skill's, then a role's, then a project's.
  const withEvidence = [
    ...ids
      .filter((id) => id.startsWith("skill:"))
      .map((id) => ({ id, evidence: `evidence:${id.slice("skill:".length)}` })),
    ...ids.filter(isEntry).map((id) => ({ id, evidence: `evidence:${id}` })),
  ]
    .filter(({ evidence }) => ctx.facts.has(evidence))
    .slice(0, 2);
  const sentence = (text: string) => (/[.!?]$/u.test(text) ? text : `${text}.`);
  // Without evidence, a role or project the candidate listed; a skill already named is enough
  // only when there is no entry to state either.
  const statements = withEvidence.length
    ? withEvidence.map(({ evidence }) => ctx.facts.get(evidence)!)
    : ids
        .filter(isEntry)
        .slice(0, 2)
        .map((id) => entryStatement(ctx.facts.get(id)!));
  const cited = withEvidence.length
    ? withEvidence.flatMap(({ id, evidence }) => [evidence, id])
    : ids.filter(isEntry).slice(0, 2);
  if (statements.length === 0) return grounded;
  if (
    withEvidence.length === 0 &&
    paragraphs.length >= 2 &&
    paragraphs.some((p) => namesCandidateSkill(p.text))
  ) {
    return grounded;
  }
  let item = { text: statements.map(sentence).join(" "), cites: cited };
  if (item.text.length > OUTPUT_LIMITS.paragraph) {
    item = {
      text: sentence(statements[0]),
      cites: withEvidence.length ? cited.slice(0, 2) : cited.slice(0, 1),
    };
  }
  if (item.text.length > OUTPUT_LIMITS.paragraph || /[\p{Cc}\p{Cf}]/u.test(item.text)) {
    return grounded;
  }
  if (!checkItem(item, ctx, { threshold: OVERLAP_THRESHOLDS.paragraph }).ok) return grounded;
  const at = Math.min(1, paragraphs.length);
  return {
    ...grounded,
    content: {
      ...grounded.content,
      paragraphs: [...paragraphs.slice(0, at), item, ...paragraphs.slice(at)],
    },
    ownParagraph: true,
  };
}
