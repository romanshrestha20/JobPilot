import type { Proposal } from "@/features/cv-import";

/**
 * The items a user ticked on the review form, with their (possibly edited) values, as plain
 * inputs for the candidate-profile use cases, which validate them exactly as on the profile page.
 * Only positions that exist in the stored suggestions are read, so a crafted form cannot add more
 * items than were suggested; an unticked item is never read at all.
 */
export type AcceptedItems = {
  profile: { headline?: string; summary?: string; location?: string };
  skills: { name: string; level: null; yearsOfExperience: null; evidence: null }[];
  experience: {
    kind: string;
    title: string;
    organisation: string;
    startMonth: string;
    endMonth: string;
    description: string;
    skillIds: string;
  }[];
  education: {
    institution: string;
    qualification: string;
    fieldOfStudy: string;
    startMonth: string;
    endMonth: string;
    description: string;
  }[];
  projects: {
    name: string;
    contribution: string;
    description: string;
    url: string;
    startMonth: string;
    endMonth: string;
    skillIds: string;
  }[];
};

const read = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};
const ticked = (form: FormData, key: string) => form.get(`${key}.accept`) === "on";

export function readAcceptedItems(form: FormData, proposal: Proposal): AcceptedItems {
  const accepted: AcceptedItems = {
    profile: {},
    skills: [],
    experience: [],
    education: [],
    projects: [],
  };
  for (const field of ["headline", "summary", "location"] as const) {
    if (proposal[field] !== null && ticked(form, field))
      accepted.profile[field] = read(form, `${field}.value`);
  }
  proposal.skills.forEach((_, i) => {
    if (ticked(form, `skill.${i}`)) {
      accepted.skills.push({
        name: read(form, `skill.${i}.name`),
        level: null,
        yearsOfExperience: null,
        evidence: null,
      });
    }
  });
  proposal.experience.forEach((_, i) => {
    const key = `exp.${i}`;
    if (!ticked(form, key)) return;
    accepted.experience.push({
      kind: read(form, `${key}.kind`) || "job",
      title: read(form, `${key}.title`),
      organisation: read(form, `${key}.organisation`),
      startMonth: read(form, `${key}.startMonth`),
      endMonth: read(form, `${key}.endMonth`),
      description: read(form, `${key}.description`),
      skillIds: "",
    });
  });
  proposal.education.forEach((_, i) => {
    const key = `edu.${i}`;
    if (!ticked(form, key)) return;
    accepted.education.push({
      institution: read(form, `${key}.institution`),
      qualification: read(form, `${key}.qualification`),
      fieldOfStudy: read(form, `${key}.fieldOfStudy`),
      startMonth: read(form, `${key}.startMonth`),
      endMonth: read(form, `${key}.endMonth`),
      description: "",
    });
  });
  proposal.projects.forEach((_, i) => {
    const key = `proj.${i}`;
    if (!ticked(form, key)) return;
    accepted.projects.push({
      name: read(form, `${key}.name`),
      contribution: "",
      description: read(form, `${key}.description`),
      url: "",
      startMonth: "",
      endMonth: "",
      skillIds: "",
    });
  });
  return accepted;
}

export function countAccepted(items: AcceptedItems): number {
  return (
    Object.keys(items.profile).length +
    items.skills.length +
    items.experience.length +
    items.education.length +
    items.projects.length
  );
}
