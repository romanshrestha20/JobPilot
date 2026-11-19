import { LANGUAGE_NAMES } from "./skill-dictionary";
import { SKILL_PATTERNS, blankMatches } from "./skill-scan";
import {
  REQUIREMENT_LIMITS,
  REQUIREMENTS_SCHEMA_VERSION,
  type JobRequirements,
  type WorkMode,
} from "./requirements";
import { NUMBER_WORDS, normalizeText } from "./text";

/** Shown wherever a result came from this extractor. It is keyword matching, not AI. */
export const DEMO_LABEL = "Demo extraction (no AI model)";

const PREFERRED_CUE = /nice[- ]to[- ]have|preferred|bonus|a plus|is a plus|desirable/iu;
const REQUIRED_CUE =
  /requirements?|required|must[- ]have|qualifications|responsibilities|you have/iu;

const EDUCATION_CUE = /\b(?:degree|bachelor|master|diploma|phd|certification|certified)\b/iu;
const EXPERIENCE_CUE = /\bexperience (?:with|in|of|building|running)\b/iu;
const RESPONSIBILITIES_HEADING =
  /^(?:responsibilities|what you(?:'|\u2019)?ll do|your role|the role)\b/iu;
const HEADING = /^[^\s\-*\u2022].{0,60}:\s*$/u;

/** A line without its bullet, at most the quote limit (still a substring of the text). */
const quoteOf = (line: string) =>
  line
    .replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/u, "")
    .trim()
    .slice(0, REQUIREMENT_LIMITS.quote)
    .trim();

const YEARS = new RegExp(
  `(?<![\\p{L}\\p{N}])(\\d{1,2}|${Object.keys(NUMBER_WORDS).join("|")})\\+?\\s*(?:years?|yrs?)(?![\\p{L}])`,
  "iu",
);

/**
 * Deterministic keyword extractor behind the demo provider. It finds dictionary skills, the
 * first "N years" phrase, language names and work-mode words. Everything it returns is copied
 * from the text, so it also passes grounding. It cannot understand context: treat its output
 * only as a stand-in for a model.
 */
export function demoExtractRequirements(jobText: string): JobRequirements {
  const required: JobRequirements["requiredSkills"] = [];
  const preferred: JobRequirements["preferredSkills"] = [];
  const seen = new Set<string>();
  const languages: JobRequirements["languages"] = [];
  let minYears: number | null = null;
  let workMode: WorkMode | null = null;

  const education: JobRequirements["education"] = [];
  const experience: JobRequirements["experience"] = [];
  const responsibilities: JobRequirements["responsibilities"] = [];

  let inPreferred = false;
  let inResponsibilities = false;
  for (const line of jobText.split(/\r?\n/u)) {
    if (PREFERRED_CUE.test(line)) inPreferred = true;
    else if (REQUIRED_CUE.test(line)) inPreferred = false;

    const trimmed = line.trim();
    if (RESPONSIBILITIES_HEADING.test(trimmed)) inResponsibilities = true;
    else if (trimmed === "" || HEADING.test(trimmed)) inResponsibilities = false;
    else if (inResponsibilities && quoteOf(line) !== "") {
      responsibilities.push({ quote: quoteOf(line) });
    }
    if (EDUCATION_CUE.test(line) && quoteOf(line) !== "") {
      education.push({ quote: quoteOf(line), required: !inPreferred });
    } else if (EXPERIENCE_CUE.test(line) && !YEARS.test(line) && quoteOf(line) !== "") {
      experience.push({ quote: quoteOf(line), required: !inPreferred });
    }

    // Longest terms first; blank out what matched so "Node.js" is not also read as "Node".
    let rest = line;
    for (const { pattern, everywhere, key, name } of SKILL_PATTERNS) {
      const match = pattern.exec(rest);
      if (!match) continue;
      rest = blankMatches(rest, everywhere);
      if (seen.has(key)) continue;
      seen.add(key);
      const skill = { name, quote: match[0].slice(0, REQUIREMENT_LIMITS.quote) };
      (inPreferred ? preferred : required).push(skill);
    }

    if (minYears === null) {
      const years = YEARS.exec(line);
      if (years) {
        const value = NUMBER_WORDS[years[1].toLowerCase()] ?? Number(years[1]);
        minYears = Math.min(value, REQUIREMENT_LIMITS.maxYears);
      }
    }

    const lower = normalizeText(line);
    for (const language of LANGUAGE_NAMES) {
      if (new RegExp(`(?<![\\p{L}])${language.toLowerCase()}(?![\\p{L}])`, "u").test(lower)) {
        if (!languages.some((entry) => entry.language === language)) {
          languages.push({ language, required: !inPreferred });
        }
      }
    }

    if (workMode === null) {
      if (/\bhybrid\b/u.test(lower)) workMode = "hybrid";
      else if (/\bremote(?:ly)?\b/u.test(lower)) workMode = "remote";
      else if (/\bon[- ]?site\b|\bin[- ]office\b/u.test(lower)) workMode = "onsite";
    }
  }

  return {
    schemaVersion: REQUIREMENTS_SCHEMA_VERSION,
    requiredSkills: required.slice(0, REQUIREMENT_LIMITS.skills),
    preferredSkills: preferred.slice(0, REQUIREMENT_LIMITS.skills),
    minYearsExperience: minYears,
    languages: languages.slice(0, REQUIREMENT_LIMITS.languages),
    workMode,
    locations: [],
    education: education.slice(0, REQUIREMENT_LIMITS.education),
    experience: experience.slice(0, REQUIREMENT_LIMITS.experience),
    responsibilities: responsibilities.slice(0, REQUIREMENT_LIMITS.responsibilities),
  };
}
