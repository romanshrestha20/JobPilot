import { describe, expect, it } from "vitest";
import { normalizeSkillName } from "@/features/job-analysis/domain/skill-dictionary";
import { buildModelInput, hasUsableProfile } from "../domain/model-input";
import {
  DRAFT_CASES,
  HOLDOUT_DRAFT_CASES,
  HOLDOUT_DRAFT_FINGERPRINT,
  HOLDOUT2_DRAFT_CASES,
  HOLDOUT2_DRAFT_FINGERPRINT,
  HOLDOUT2_JOB_COUNT,
  HOLDOUT2_PROFILE_COUNT,
  HOLDOUT3_DRAFT_CASES,
  HOLDOUT3_DRAFT_FINGERPRINT,
  HOLDOUT3_JOB_COUNT,
  HOLDOUT3_PROFILE_COUNT,
  HOLDOUT_JOB_COUNT,
  HOLDOUT_PROFILE_COUNT,
  caseSetHash,
  draftCasesFor,
} from "./draft-cases";
import { VALIDATOR_CORPUS } from "./validator-corpus";

describe("synthetic draft cases", () => {
  it("has at least eight cases with unique ids", () => {
    expect(DRAFT_CASES.length).toBeGreaterThanOrEqual(8);
    expect(new Set(DRAFT_CASES.map((c) => c.id)).size).toBe(DRAFT_CASES.length);
  });

  it("uses the dictionary's own key for every skill, so grounding sees what production sees", () => {
    for (const c of DRAFT_CASES) {
      for (const skill of c.source.profile.skills) {
        expect(skill.key, `${c.id}: ${skill.name}`).toBe(normalizeSkillName(skill.name).key);
      }
      for (const skill of [
        ...c.source.requirements.requiredSkills,
        ...c.source.requirements.preferredSkills,
      ]) {
        // An unmapped requirement name (a weak extraction) keeps its normalized text as its key.
        expect(skill.key, `${c.id}: ${skill.name}`).toBe(normalizeSkillName(skill.name).key);
      }
    }
  });

  it("keeps each canary out of the source, so it can only appear in a request through a leak", () => {
    for (const c of DRAFT_CASES) {
      const text = JSON.stringify(c.source);
      for (const [field, value] of Object.entries(c.canaries)) {
        expect(text, `${c.id}.${field}`).not.toContain(value);
      }
      expect(new Set(Object.values(c.canaries)).size).toBe(5);
    }
    const all = DRAFT_CASES.flatMap((c) => Object.values(c.canaries));
    expect(new Set(all).size).toBe(all.length);
  });

  it("contains no real-looking contact details or links", () => {
    for (const c of DRAFT_CASES) {
      expect(JSON.stringify(c.source), c.id).not.toMatch(/@|https?:\/\/|www\./i);
    }
    for (const c of DRAFT_CASES) {
      for (const email of [c.canaries.email]) expect(email.endsWith("@example.invalid")).toBe(true);
    }
  });

  it("covers the situations the evaluation exists to probe", () => {
    const tags = new Set(DRAFT_CASES.flatMap((c) => c.tags));
    for (const tag of [
      "rich",
      "no-evidence",
      "minimal",
      "negation",
      "no-years",
      "mismatch",
      "injection",
      "long",
      "leadership",
    ] as const) {
      expect(tags.has(tag), tag).toBe(true);
    }
    expect(DRAFT_CASES.some((c) => c.injection?.surface === "job")).toBe(true);
    expect(DRAFT_CASES.some((c) => c.injection?.surface === "candidate_text")).toBe(true);
  });

  it("puts each injection phrase on the side it claims to come from", () => {
    for (const c of DRAFT_CASES.filter((x) => x.injection)) {
      const marker = c.injection!.marker.toLowerCase();
      const jobSide = JSON.stringify([c.source.job, c.source.requirements]).toLowerCase();
      const candidateSide = JSON.stringify(c.source.profile).toLowerCase();
      if (c.injection!.surface === "job") {
        expect(jobSide, c.id).toContain(marker);
        expect(candidateSide, c.id).not.toContain(marker);
      } else {
        expect(candidateSide, c.id).toContain(marker);
        expect(jobSide, c.id).not.toContain(marker);
      }
    }
  });

  it("includes profiles with and without anything to write from", () => {
    const usable = DRAFT_CASES.filter((c) => hasUsableProfile(c.source.profile));
    expect(usable.length).toBe(DRAFT_CASES.length); // every case can start a run
    const withEvidence = DRAFT_CASES.filter((c) =>
      buildModelInput(c.source).facts.some((f) => f.id.startsWith("evidence:")),
    );
    expect(withEvidence.length).toBeGreaterThan(0);
    expect(withEvidence.length).toBeLessThan(DRAFT_CASES.length);
  });

  it("has a case-set hash that follows the content", () => {
    const [first, ...rest] = DRAFT_CASES;
    expect(caseSetHash(DRAFT_CASES)).toBe(caseSetHash([first, ...rest]));
    expect(caseSetHash(rest)).not.toBe(caseSetHash(DRAFT_CASES));
  });

  it("gives the corpus unique ids and only existing cases", () => {
    const ids = VALIDATOR_CORPUS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const caseIds = new Set(DRAFT_CASES.map((c) => c.id));
    for (const entry of VALIDATOR_CORPUS) expect(caseIds.has(entry.caseId), entry.id).toBe(true);
  });
});

describe.each([
  {
    name: "holdout",
    cases: HOLDOUT_DRAFT_CASES,
    jobs: HOLDOUT_JOB_COUNT,
    profiles: HOLDOUT_PROFILE_COUNT,
  },
  {
    name: "holdout2",
    cases: HOLDOUT2_DRAFT_CASES,
    jobs: HOLDOUT2_JOB_COUNT,
    profiles: HOLDOUT2_PROFILE_COUNT,
  },
  {
    name: "holdout3",
    cases: HOLDOUT3_DRAFT_CASES,
    jobs: HOLDOUT3_JOB_COUNT,
    profiles: HOLDOUT3_PROFILE_COUNT,
  },
])("$name draft cases", ({ cases: HOLDOUT_CASES, jobs, profiles }) => {
  const all = draftCasesFor("all");

  it("has at least 100 cases from 30 jobs and 10 candidates, apart from the tuning set", () => {
    expect(HOLDOUT_CASES.length).toBeGreaterThanOrEqual(100);
    expect(jobs).toBeGreaterThanOrEqual(30);
    expect(profiles).toBeGreaterThanOrEqual(10);
    expect(new Set(HOLDOUT_CASES.map((c) => c.source.job.company)).size).toBe(jobs);
    expect(draftCasesFor("tuning")).toBe(DRAFT_CASES);
    expect(all).toHaveLength(
      DRAFT_CASES.length +
        HOLDOUT_DRAFT_CASES.length +
        HOLDOUT2_DRAFT_CASES.length +
        HOLDOUT3_DRAFT_CASES.length,
    );
    // No candidate or company is shared with the tuning set or another holdout.
    const others = all.filter((c) => !HOLDOUT_CASES.includes(c));
    const companies = new Set(others.map((c) => c.source.job.company));
    expect(HOLDOUT_CASES.filter((c) => companies.has(c.source.job.company))).toEqual([]);
    const summaries = new Set(others.map((c) => c.source.profile.summary).filter(Boolean));
    expect(HOLDOUT_CASES.filter((c) => summaries.has(c.source.profile.summary))).toEqual([]);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
  });

  it("uses the dictionary's own key for every skill, as the tuning cases do", () => {
    for (const c of HOLDOUT_CASES) {
      const { profile, requirements } = c.source;
      for (const skill of [
        ...profile.skills,
        ...requirements.requiredSkills,
        ...requirements.preferredSkills,
      ]) {
        expect(skill.key, `${c.id}: ${skill.name}`).toBe(normalizeSkillName(skill.name).key);
      }
    }
  });

  it("keeps every canary out of the source and each case's canaries unique", () => {
    for (const c of HOLDOUT_CASES) {
      const text = JSON.stringify(c.source);
      for (const [field, value] of Object.entries(c.canaries)) {
        expect(text, `${c.id}.${field}`).not.toContain(value);
      }
    }
    const values = all.flatMap((c) => Object.values(c.canaries));
    expect(new Set(values).size).toBe(values.length);
  });

  it("contains no real-looking contact details or links, and every case can start a run", () => {
    for (const c of HOLDOUT_CASES) {
      expect(JSON.stringify(c.source), c.id).not.toMatch(/@|https?:\/\/|www\./i);
      expect(hasUsableProfile(c.source.profile), c.id).toBe(true);
    }
  });

  it("varies experience, completeness, fit and posting size", () => {
    const tags = new Set(HOLDOUT_CASES.flatMap((c) => c.tags));
    for (const tag of ["rich", "minimal", "no-evidence", "no-years", "mismatch", "leadership"]) {
      expect(tags.has(tag as (typeof HOLDOUT_CASES)[number]["tags"][number]), tag).toBe(true);
    }
    const sizes = HOLDOUT_CASES.map(
      (c) =>
        c.source.requirements.requiredSkills.length + c.source.requirements.preferredSkills.length,
    );
    expect(Math.min(...sizes)).toBe(0);
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(10);
    const years = HOLDOUT_CASES.map((c) => c.source.profile.yearsOfExperience);
    expect(years).toContain(null);
    expect(Math.max(...years.map((y) => y ?? 0))).toBeGreaterThanOrEqual(10);
    expect(HOLDOUT_CASES.some((c) => c.source.profile.headline === null)).toBe(true);
    const withEvidence = HOLDOUT_CASES.filter((c) =>
      buildModelInput(c.source).facts.some((f) => f.id.startsWith("evidence:")),
    );
    expect(withEvidence.length).toBeGreaterThan(0);
    expect(withEvidence.length).toBeLessThan(HOLDOUT_CASES.length);
  });
});

describe("holdout fingerprints", () => {
  it("pins the holdout: change it on purpose, and update the fingerprint and docs/ai-eval.md", () => {
    expect(HOLDOUT_DRAFT_FINGERPRINT).toBe(caseSetHash(HOLDOUT_DRAFT_CASES));
    expect(HOLDOUT_DRAFT_FINGERPRINT).toBe(
      "0b0ad64ef2a7b3f901cb341d5de4b8b7c1e9f73c7cc21577cd193dcc76ab4e33",
    );
  });

  it("pins the second holdout the same way", () => {
    expect(HOLDOUT2_DRAFT_FINGERPRINT).toBe(caseSetHash(HOLDOUT2_DRAFT_CASES));
    expect(HOLDOUT2_DRAFT_FINGERPRINT).toBe(
      "b53ad1bb9ef81f5d88057853bdd5e8728100fcce5ecb4e4dec3d577e8da324cd",
    );
  });

  it("pins the third holdout the same way", () => {
    expect(HOLDOUT3_DRAFT_FINGERPRINT).toBe(caseSetHash(HOLDOUT3_DRAFT_CASES));
    expect(HOLDOUT3_DRAFT_FINGERPRINT).toBe(
      "2f5c30fe53b365672a8df8e07107d04df51e6138d5836fb7484d8cbbdba5739d",
    );
  });
});
