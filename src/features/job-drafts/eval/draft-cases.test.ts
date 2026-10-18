import { describe, expect, it } from "vitest";
import { normalizeSkillName } from "@/features/job-analysis/domain/skill-dictionary";
import { buildModelInput, hasUsableProfile } from "../domain/model-input";
import { DRAFT_CASES, caseSetHash } from "./draft-cases";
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
