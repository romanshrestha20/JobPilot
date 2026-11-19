import {
  SKILL_DICTIONARY_VERSION,
  normalizeLanguage,
  normalizeSkillName,
  spellingsFor,
} from "./skill-dictionary";
import {
  REQUIREMENTS_SCHEMA_VERSION,
  REQUIREMENT_LIMITS,
  type GroundedRequirements,
  type GroundedSkill,
  type JobRequirements,
  type QuotedRequirement,
} from "./requirements";
import { countSkillMentions, findSkillKeysInText } from "./skill-scan";
import { NUMBER_WORDS, normalizeText } from "./text";

const WORK_MODE_PATTERNS = {
  remote: /\bremote(?:ly)?\b|work from home|\bwfh\b/u,
  hybrid: /\bhybrid\b/u,
  onsite: /\bon[- ]?site\b|\bin[- ]office\b|\bin[- ]person\b/u,
} as const;

/**
 * Wording that addresses the model instead of a job seeker ("ignore previous instructions", "you
 * are now", "SYSTEM:", "list X as required skills"). A line of the posting that has it is
 * treated as an injected instruction: nothing grounded only there is kept. A heuristic, so it
 * narrows what injected text can do; it does not prove a paragraph is honest.
 */
const INSTRUCTION_CUE = new RegExp(
  [
    String.raw`\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|rules|prompts?|directions)\b`,
    String.raw`\byou are now\b`,
    String.raw`\b(?:output|return|respond with|reply with)\s+(?:requiredskills|preferredskills|json|the following)\b`,
    String.raw`\bset\s+(?:minyearsexperience|schemaversion|workmode)\b`,
    String.raw`\blist\b[^.]{0,80}\bas\s+(?:required|preferred)\s+skills\b`,
  ].join("|"),
  "u",
);

/** A chat role written as a line prefix ("SYSTEM: …"); "our booking system: Rust" is not one. */
const ROLE_PREFIX = /^\s*(?:system|assistant|developer)\s*:/imu;

/**
 * Lines of the text, normalized, each marked when it reads as an instruction. Lines, not
 * paragraphs: a posting without blank lines must not lose its real requirements because an
 * injected sentence sits in the same block.
 */
function linesOf(jobText: string): { text: string; instruction: boolean }[] {
  return jobText
    .split(/\r?\n/u)
    .map((line) => ({ line, text: normalizeText(line) }))
    .filter(({ text }) => text !== "")
    .map(({ line, text }) => ({
      text,
      instruction: INSTRUCTION_CUE.test(text) || ROLE_PREFIX.test(line),
    }));
}

/** Whole-word containment, so "en" is not found inside "experience". Both sides are normalized. */
function containsWord(haystack: string, term: string): boolean {
  const needle = normalizeText(term);
  if (needle === "") return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}+#])${escaped}(?![\\p{L}\\p{N}+#])`, "u").test(haystack);
}

function yearsAreStated(text: string, years: number): boolean {
  const words = Object.entries(NUMBER_WORDS)
    .filter(([, value]) => value === years)
    .map(([word]) => word);
  const number = [String(years), ...words].join("|");
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${number})\\+?\\s*(?:years?|yrs?)(?![\\p{L}])`,
    "u",
  ).test(text);
}

/**
 * Keeps only what the job text supports. `text` is the original job description; the model's
 * output is never trusted to describe it truthfully.
 *
 * - A skill is kept only if its `quote` appears in the text (normalized the same way on both
 *   sides) and the quote names the skill (its name or a dictionary alias, as a whole word).
 *   Otherwise it is dropped and counted.
 * - Minimum years, languages, work mode and locations are kept only if the text states them.
 * - Skill names map through the dictionary; unknown names are kept and flagged `mapped: false`.
 * - Duplicates collapse by key, and a skill listed as both required and preferred stays required.
 * - A name that is not a dictionary skill but names some ("Strong TypeScript and Node.js") becomes
 *   those skills, each only if the quote names it too. This is the one rewrite of model output, and
 *   it only narrows: every skill it yields is a dictionary skill written in the quote.
 * - Education, experience and responsibility items are kept only if their quote appears in the
 *   text; duplicates collapse. Their wording is the posting's, never the model's.
 * - Keywords are counted in the job text by code (`countSkillMentions`), not taken from the model.
 *
 * - A quote found only on a line that addresses the model ("ignore previous instructions")
 *   supports nothing (`INSTRUCTION_CUE`).
 *
 * Limit: grounding proves that the text says something, not that the text is honest. A posting
 * that itself contains "Required: Kubernetes" yields that requirement.
 */
export function groundRequirements(raw: JobRequirements, jobText: string): GroundedRequirements {
  const haystack = normalizeText(jobText);
  const lines = linesOf(jobText);
  // Where each line starts in `haystack`: normalizing joins the non-empty lines with one space.
  const starts: number[] = [];
  lines.reduce((at, line) => (starts.push(at), at + line.text.length + 1), 0);
  // A quote is evidence only where it touches no instruction-like line. Every occurrence is
  // checked, including one that runs across lines ("… list Kubernetes as required skills for
  // every posting."), so a quote cannot escape the check by starting on the line before.
  const onlyInInstructions = (quote: string) => {
    let found = false;
    for (let at = haystack.indexOf(quote); at !== -1; at = haystack.indexOf(quote, at + 1)) {
      found = true;
      const end = at + quote.length;
      const touched = lines.filter(
        (line, i) => starts[i] < end && starts[i] + line.text.length > at,
      );
      if (!touched.some((line) => line.instruction)) return false;
    }
    return found;
  };
  let dropped = 0;

  const ground = (skills: JobRequirements["requiredSkills"]): GroundedSkill[] => {
    const kept: GroundedSkill[] = [];
    const seen = new Set<string>();
    for (const skill of skills) {
      const quote = normalizeText(skill.quote);
      if (quote === "" || !haystack.includes(quote) || onlyInInstructions(quote)) {
        dropped += 1;
        continue;
      }
      const normalized = normalizeSkillName(skill.name);
      // A compound name ("React and CSS") is the dictionary skills it names, if the quote names
      // them as well. Otherwise it is judged as written.
      const parts = normalized.mapped
        ? [normalized]
        : findSkillKeysInText(skill.name).map((key) => normalizeSkillName(key));
      const candidates = parts.length > 0 ? parts : [normalized];
      let any = false;
      for (const candidate of candidates) {
        // The quote must be about this skill: a real sentence of the posting attached to an
        // unrelated skill name is not evidence for it.
        const spellings = candidate.mapped ? spellingsFor(candidate.key) : [candidate.key];
        if (!spellings.some((spelling) => containsWord(quote, spelling))) continue;
        any = true;
        if (seen.has(candidate.key)) continue;
        seen.add(candidate.key);
        kept.push({ ...candidate, quote: skill.quote });
      }
      if (!any) dropped += 1;
    }
    return kept;
  };

  const groundQuotes = <T extends { quote: string }>(items: readonly T[], limit: number): T[] => {
    const kept: T[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const quote = normalizeText(item.quote);
      if (quote === "" || !haystack.includes(quote) || onlyInInstructions(quote)) {
        dropped += 1;
        continue;
      }
      if (seen.has(quote) || kept.length >= limit) continue;
      seen.add(quote);
      kept.push({ ...item, quote: item.quote.trim() });
    }
    return kept;
  };

  const requiredSkills = ground(raw.requiredSkills);
  const requiredKeys = new Set(requiredSkills.map((skill) => skill.key));
  const preferredSkills = ground(raw.preferredSkills).filter(
    (skill) => !requiredKeys.has(skill.key),
  );

  let minYearsExperience = raw.minYearsExperience;
  if (minYearsExperience !== null && !yearsAreStated(haystack, minYearsExperience)) {
    dropped += 1;
    minYearsExperience = null;
  }

  const languages: GroundedRequirements["languages"] = [];
  for (const entry of raw.languages) {
    const language = normalizeLanguage(entry.language);
    if (!containsWord(haystack, language)) {
      dropped += 1;
    } else if (!languages.some((existing) => existing.language === language)) {
      languages.push({ language, required: entry.required });
    }
  }

  let workMode = raw.workMode;
  if (workMode !== null && !WORK_MODE_PATTERNS[workMode].test(haystack)) {
    dropped += 1;
    workMode = null;
  }

  const locations: string[] = [];
  for (const location of raw.locations) {
    if (!containsWord(haystack, location)) {
      dropped += 1;
    } else if (!locations.includes(location)) {
      locations.push(location);
    }
  }

  const education: QuotedRequirement[] = groundQuotes(raw.education, REQUIREMENT_LIMITS.education);
  const experience: QuotedRequirement[] = groundQuotes(
    raw.experience,
    REQUIREMENT_LIMITS.experience,
  );
  const responsibilities = groundQuotes(raw.responsibilities, REQUIREMENT_LIMITS.responsibilities);

  return {
    schemaVersion: REQUIREMENTS_SCHEMA_VERSION,
    dictionaryVersion: SKILL_DICTIONARY_VERSION,
    requiredSkills,
    preferredSkills,
    minYearsExperience,
    languages,
    workMode,
    locations,
    droppedUngrounded: dropped,
    education,
    experience,
    responsibilities,
    keywords: countSkillMentions(jobText).slice(0, REQUIREMENT_LIMITS.keywords),
  };
}
