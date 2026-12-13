import type { ExtractionOutput, Proposal } from "./proposal";

/**
 * Keeps only what the CV itself says (ADR 0017, decision 11). The model may leave things out; it
 * may not add them. Every kept value is compared with the CV text in a normalised form (case,
 * Unicode compatibility forms, whitespace and bullet characters folded):
 *
 * - a skill, a role title, an organisation, an institution, a qualification, a field of study and
 *   a project name must appear in the text, as a whole word or phrase;
 * - a headline, a location and the summary must appear as written;
 * - a description keeps only the lines or sentences that appear as written;
 * - a date keeps its month only if the year appears in the text; "present" means no end month.
 *
 * Items that fail are counted in `dropped` and never shown.
 */
export function groundExtraction(output: ExtractionOutput, cvText: string): Proposal {
  const haystack = fold(cvText);
  let dropped = 0;
  const keep = (value: string | null | undefined, max: number): string | null => {
    const clean = tidy(value, max);
    if (!clean) return null;
    if (containsPhrase(haystack, fold(clean))) return clean;
    dropped += 1;
    return null;
  };
  const keepOptional = (value: string | null | undefined, max: number) =>
    tidy(value, max) ? keep(value, max) : null;

  const skills: string[] = [];
  const seen = new Set<string>();
  for (const raw of output.skills) {
    const skill = keep(raw, 80);
    if (!skill || seen.has(fold(skill))) continue;
    seen.add(fold(skill));
    if (skills.length < 50) skills.push(skill);
  }

  const experience = output.experience.flatMap((entry) => {
    const title = keep(entry.title, 120);
    const organisation = keep(entry.organisation, 120);
    if (!title || !organisation) return [];
    return [
      {
        title,
        organisation,
        startMonth: groundMonth(entry.start, haystack),
        endMonth: groundMonth(entry.end, haystack),
        description: groundSentences(entry.description, haystack, 1000),
      },
    ];
  });

  const education = output.education.flatMap((entry) => {
    const institution = keep(entry.institution, 120);
    if (!institution) return [];
    return [
      {
        institution,
        qualification: keepOptional(entry.qualification, 120),
        fieldOfStudy: keepOptional(entry.fieldOfStudy, 120),
        startMonth: groundMonth(entry.start, haystack),
        endMonth: groundMonth(entry.end, haystack),
      },
    ];
  });

  const projects = output.projects.flatMap((entry) => {
    const name = keep(entry.name, 120);
    if (!name) return [];
    return [{ name, description: groundSentences(entry.description, haystack, 1000) }];
  });

  return {
    schemaVersion: 1,
    headline: keepOptional(output.headline, 120),
    summary: groundSummary(output.summary, haystack),
    location: keepOptional(output.location, 120),
    skills,
    experience,
    education,
    projects,
    dropped: dropped + countDroppedSentences(output, haystack),
  };
}

/** Lower case, NFKC, bullets and dashes as spaces, single spaces. */
export function fold(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[•‣▪●⁃∙·▪•◦]/g, " ")
    .replace(/[‐-―]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function tidy(value: string | null | undefined, max: number): string | null {
  if (typeof value !== "string") return null;
  const clean = value
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length >= 1 && clean.length <= max ? clean : null;
}

/** The phrase occurs in the text, not inside a longer word ("Go" is not in "good"). */
export function containsPhrase(haystack: string, phrase: string): boolean {
  if (phrase.length < 1) return false;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(phrase, from);
    if (at < 0) return false;
    const before = at === 0 ? "" : haystack[at - 1];
    const after = haystack[at + phrase.length] ?? "";
    const wordChar = /[\p{L}\p{N}]/u;
    const startsWithWord = wordChar.test(phrase[0]);
    const endsWithWord = wordChar.test(phrase[phrase.length - 1]);
    if ((!startsWithWord || !wordChar.test(before)) && (!endsWithWord || !wordChar.test(after))) {
      return true;
    }
    from = at + 1;
  }
}

const PRESENT = /^(present|current|now|ongoing|today)$/i;

function groundMonth(value: string | null | undefined, haystack: string): string | null {
  if (!value || PRESENT.test(value.trim())) return null;
  const match = value.trim().match(/^(\d{4})(?:[-/.](\d{1,2}))?$/);
  if (!match) return null;
  const [, year, rawMonth] = match;
  if (!rawMonth || !containsPhrase(haystack, year)) return null;
  const monthNumber = Number(rawMonth);
  if (monthNumber < 1 || monthNumber > 12) return null;
  return `${year}-${String(monthNumber).padStart(2, "0")}`;
}

function sentencesOf(text: string): string[] {
  return text
    .split(/\n|(?<=[.!?])\s+/)
    .map((part) => part.replace(/^[\s•▪●•▪◦*-]+/, "").trim())
    .filter((part) => part.length > 0);
}

function groundSentences(value: string | null | undefined, haystack: string, max: number) {
  if (!value) return null;
  const kept = sentencesOf(value).filter((sentence) => containsPhrase(haystack, fold(sentence)));
  const joined = kept.join("\n").slice(0, max).trim();
  return joined.length > 0 ? joined : null;
}

function groundSummary(value: string | null | undefined, haystack: string) {
  const clean = tidy(value, 2000);
  if (!clean) return null;
  const sentences = sentencesOf(clean);
  // The summary is all-or-nothing: a summary with one invented sentence is not the CV's summary.
  return sentences.length > 0 && sentences.every((s) => containsPhrase(haystack, fold(s)))
    ? clean
    : null;
}

function countDroppedSentences(output: ExtractionOutput, haystack: string): number {
  const descriptions = [
    ...output.experience.map((entry) => entry.description),
    ...output.projects.map((entry) => entry.description),
  ];
  let dropped = 0;
  for (const description of descriptions) {
    if (!description) continue;
    dropped += sentencesOf(description).filter((s) => !containsPhrase(haystack, fold(s))).length;
  }
  const summary = tidy(output.summary, 2000);
  if (summary && groundSummary(summary, haystack) === null) dropped += 1;
  return dropped;
}
