import type { GroundedRequirements } from "./requirements";

/**
 * A plain summary of what the employer asks for, written by code from the grounded requirements
 * only: no model writes it and it adds nothing the analysis did not find. Every sentence restates
 * a computed fact (a list, a count, a stated number), so it can be checked against the lists shown
 * beside it. Quoted text from the posting is not repeated here; it is shown in its own sections.
 */
export function explainRequirements(requirements: GroundedRequirements): string[] {
  const sentences: string[] = [];
  const names = (skills: { name: string }[]) => list(skills.map((skill) => skill.name));

  if (requirements.requiredSkills.length > 0) {
    sentences.push(`The posting requires ${names(requirements.requiredSkills)}.`);
  }
  if (requirements.preferredSkills.length > 0) {
    sentences.push(
      `${requirements.requiredSkills.length > 0 ? "It would also like" : "It would like"} ${names(
        requirements.preferredSkills,
      )}, but does not require ${requirements.preferredSkills.length === 1 ? "it" : "them"}.`,
    );
  }
  if (requirements.minYearsExperience !== null) {
    const years = requirements.minYearsExperience;
    sentences.push(`It asks for at least ${years} year${years === 1 ? "" : "s"} of experience.`);
  }

  const education = requirements.education ?? [];
  const experience = requirements.experience ?? [];
  const asks: string[] = [];
  if (education.length > 0) asks.push(count(education.length, "education requirement"));
  if (experience.length > 0) asks.push(count(experience.length, "other experience requirement"));
  if (asks.length > 0) {
    const optional = [...education, ...experience].filter((item) => !item.required).length;
    sentences.push(
      `It names ${list(asks)}${optional > 0 ? `, ${optional} of them marked as preferred` : ""}.`,
    );
  }
  const duties = requirements.responsibilities?.length ?? 0;
  if (duties > 0)
    sentences.push(`It lists ${count(duties, "responsibility", "responsibilities")}.`);

  const required = requirements.languages.filter((l) => l.required).map((l) => l.language);
  const preferred = requirements.languages.filter((l) => !l.required).map((l) => l.language);
  if (required.length > 0) {
    sentences.push(`${list(required)} ${required.length === 1 ? "is" : "are"} required.`);
  }
  if (preferred.length > 0) {
    sentences.push(`${list(preferred)} ${preferred.length === 1 ? "is" : "are"} a plus.`);
  }

  const mode = requirements.workMode
    ? { remote: "remote", hybrid: "hybrid", onsite: "on-site" }[requirements.workMode]
    : null;
  if (mode && requirements.locations.length > 0) {
    sentences.push(`The work is ${mode}, in ${list(requirements.locations)}.`);
  } else if (mode) {
    sentences.push(`The work is ${mode}.`);
  } else if (requirements.locations.length > 0) {
    sentences.push(`The job is in ${list(requirements.locations)}.`);
  }

  const repeated = (requirements.keywords ?? []).filter((keyword) => keyword.count > 1).slice(0, 3);
  if (repeated.length > 0) {
    sentences.push(
      `The skills it mentions most often are ${list(
        repeated.map((keyword) => `${keyword.name} (${keyword.count} times)`),
      )}.`,
    );
  }

  if (sentences.length === 0) {
    sentences.push("The analysis found no specific requirements in this posting.");
  }
  return sentences;
}

function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** "A", "A and B", "A, B and C". */
function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
