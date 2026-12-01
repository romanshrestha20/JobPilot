import { describe, expect, it, vi } from "vitest";
import type { GroundedRequirements, GroundedSkill } from "@/features/job-analysis";
import {
  COMPONENT_LABELS,
  MIN_COVERAGE,
  NOT_ASSESSABLE_TEXT,
} from "@/features/job-analysis/domain/match-v1";
import { type MatchProfile, scoreMatch } from "@/features/job-analysis/domain/score-match";
import type { MatchSkill } from "@/features/job-analysis/domain/skill-state";

import { ESTIMATE_NOTE, MAX_SUGGESTIONS, explainMatch, suggestImprovements } from "./explain-match";

const TEXTS = {
  componentLabels: COMPONENT_LABELS,
  notAssessable: NOT_ASSESSABLE_TEXT,
  minCoverage: MIN_COVERAGE,
};

const skill = (name: string): GroundedSkill => ({
  key: name.toLowerCase(),
  name,
  mapped: true,
  quote: `You know ${name}.`,
});

const requirements = (over: Partial<GroundedRequirements> = {}): GroundedRequirements => ({
  schemaVersion: 1,
  dictionaryVersion: "skills-v1",
  requiredSkills: [],
  preferredSkills: [],
  minYearsExperience: null,
  languages: [],
  workMode: null,
  locations: [],
  droppedUngrounded: 0,
  ...over,
});

const described = (name: string): MatchSkill => ({
  name,
  level: "advanced",
  yearsOfExperience: 4,
  evidence: "Shipped it.",
});
const listed = (name: string): MatchSkill => ({
  name,
  level: null,
  yearsOfExperience: null,
  evidence: null,
});

const profile = (over: Partial<MatchProfile> = {}): MatchProfile => ({
  skills: [],
  yearsOfExperience: null,
  languages: [],
  workModes: [],
  location: null,
  ...over,
});

function run(reqs: GroundedRequirements, prof: MatchProfile) {
  const breakdown = scoreMatch(reqs, prof);
  return {
    breakdown,
    explanation: explainMatch(breakdown, TEXTS),
    suggestions: suggestImprovements({
      requirements: reqs,
      profile: prof,
      breakdown,
      score: scoreMatch,
    }),
  };
}

/** Worked example A (docs/ai-architecture.md section 7.6): 62, coverage 100, "Good overlap". */
const EXAMPLE_A = {
  requirements: requirements({
    requiredSkills: [
      skill("TypeScript"),
      skill("PostgreSQL"),
      skill("Kubernetes"),
      { key: "zz-inhouse", name: "ZZ-Inhouse", mapped: false, quote: "ZZ-Inhouse framework." },
    ],
    preferredSkills: [skill("Docker"), skill("GraphQL")],
    minYearsExperience: 5,
    languages: [{ language: "English", required: true }],
    workMode: "hybrid",
    locations: ["Helsinki"],
  }),
  profile: profile({
    skills: [described("TypeScript"), listed("PostgreSQL"), described("Docker")],
    yearsOfExperience: 3,
    languages: ["English"],
    workModes: ["remote", "hybrid"],
    location: "Helsinki, Finland",
  }),
};

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

describe("explainMatch on worked example A", () => {
  const { breakdown, explanation } = run(EXAMPLE_A.requirements, EXAMPLE_A.profile);

  it("is the documented result, so the explanation describes a known score", () => {
    expect(breakdown).toMatchObject({ status: "scored", score: 62, coverage: 100 });
  });

  it("states contribution, shortfall and skill counts in exact, code-written sentences", () => {
    expect(explanation.sentences.map((s) => s.text)).toEqual([
      // One part is both the top contributor and the largest shortfall: one sentence, not two.
      "The largest contribution and the largest shortfall are both in required skills (50% met, weight 50%).",
      "Required skills: 1 matched, 1 listed without detail, 1 not in your profile and 1 not compared; preferred skills: 1 matched and 1 not in your profile.",
    ]);
  });

  it("records what every sentence rests on", () => {
    expect(explanation.sentences.map((s) => s.basis)).toEqual([
      ["component:required_skills"],
      [
        "skill:required:kubernetes",
        "skill:required:postgresql",
        "skill:required:typescript",
        "skill:required:zz-inhouse",
        "skill:preferred:docker",
        "skill:preferred:graphql",
      ],
    ]);
  });
});

describe("explainMatch in other states", () => {
  it("names the parts left out of the score and why, using the scorer's own reasons", () => {
    const { explanation, breakdown } = run(
      requirements({ requiredSkills: [skill("TypeScript")], workMode: "remote" }),
      profile({ skills: [described("TypeScript")], workModes: ["remote"] }),
    );
    expect(breakdown).toMatchObject({ status: "scored", score: 100, coverage: 60 });
    expect(explanation.sentences.map((s) => s.text)).toEqual([
      // 50 of the 60 assessed weight: the nominal weight and the effective share are both given.
      "Required skills contributed most (100% met; nominal weight 50%, 83% of the assessed weight).",
      "Every assessed part is fully met.",
      "Required skills: 1 matched.",
      "Left out of the score, so not counted for or against you: preferred skills (the job does not list any); experience (the job does not state a minimum experience); languages (the job does not require a language).",
    ]);
    expect(explanation.sentences[3].basis).toEqual([
      "component:preferred_skills",
      "component:experience",
      "component:languages",
    ]);
  });

  it("says nothing is met yet when every assessed part scores zero", () => {
    const { explanation } = run(
      requirements({ requiredSkills: [skill("Rust")] }),
      profile({ skills: [described("Go")] }),
    );
    expect(explanation.sentences[0].text).toBe("None of the assessed parts are met yet.");
    expect(explanation.sentences[1].text).toBe(
      "The largest shortfall is in required skills (0% met; nominal weight 50%, 100% of the assessed weight).",
    );
  });

  it("one part both ways, singular label: the merged sentence still reads correctly", () => {
    // With the match-v1 weights only required skills can be both; a hand-built breakdown checks
    // that the wording does not depend on a plural label.
    const base = run(EXAMPLE_A.requirements, EXAMPLE_A.profile).breakdown;
    const only = {
      ...base,
      components: base.components.map((c) =>
        c.id === "experience"
          ? { id: c.id, weight: c.weight, assessable: true as const, score: 0.5 }
          : {
              id: c.id,
              weight: c.weight,
              assessable: false as const,
              reason: "job_lists_none" as const,
            },
      ),
    };
    expect(explainMatch(only, TEXTS).sentences[0]).toEqual({
      text: "The largest contribution and the largest shortfall are both in experience (50% met; nominal weight 15%, 100% of the assessed weight).",
      basis: ["component:experience"],
    });
  });

  it("different parts: separate contribution and shortfall sentences, each with its effective share", () => {
    const { explanation, breakdown } = run(
      requirements({
        requiredSkills: [skill("TypeScript"), skill("PostgreSQL")],
        preferredSkills: [skill("Docker")],
      }),
      profile({ skills: [described("TypeScript"), listed("PostgreSQL")] }),
    );
    // Required (1 + 0.5) / 2 over 50, preferred 0 over 15: 65 assessed, score 58.
    expect(breakdown).toMatchObject({ status: "scored", score: 58, coverage: 65 });
    expect(explanation.sentences.slice(0, 2)).toEqual([
      {
        text: "Required skills contributed most (75% met; nominal weight 50%, 77% of the assessed weight).",
        basis: ["component:required_skills"],
      },
      {
        text: "The largest shortfall is in preferred skills (0% met; nominal weight 15%, 23% of the assessed weight).",
        basis: ["component:preferred_skills"],
      },
    ]);
  });

  it("full coverage: the nominal weight is the effective share, so only the weight is given", () => {
    const { explanation } = run(EXAMPLE_A.requirements, EXAMPLE_A.profile);
    expect(explanation.sentences[0].text).toMatch(/\(50% met, weight 50%\)\.$/);
    expect(explanation.sentences.map((s) => s.text).join(" ")).not.toMatch(
      /nominal|assessed weight/,
    );
  });

  it("insufficient information: says why there is no score, with the real coverage and threshold", () => {
    const { explanation, breakdown } = run(
      requirements({ preferredSkills: [skill("Docker")], minYearsExperience: 2 }),
      profile({ skills: [listed("Docker")], yearsOfExperience: 4 }),
    );
    expect(breakdown).toMatchObject({ status: "insufficient_information", coverage: 30 });
    expect(explanation.sentences[0]).toEqual({
      text: `There is no score: the job and your profile give comparable detail for only 30% of the scoring weight, and at least ${MIN_COVERAGE}% is needed.`,
      basis: ["coverage"],
    });
    expect(explanation.sentences.map((s) => s.text).join(" ")).not.toMatch(/contributed|shortfall/);
  });

  it("an empty profile: no skill counts are invented", () => {
    const { explanation } = run(
      requirements({ requiredSkills: [skill("TypeScript")], minYearsExperience: 1 }),
      profile(),
    );
    expect(explanation.sentences.map((s) => s.text).join(" ")).not.toMatch(/matched|listed/);
  });

  it("no requirements: no explanation (the page states that case itself)", () => {
    expect(run(requirements(), EXAMPLE_A.profile).explanation).toEqual({ sentences: [] });
  });

  it("every number in the text is a number the breakdown contains", () => {
    const cases = [
      run(EXAMPLE_A.requirements, EXAMPLE_A.profile),
      run(
        requirements({ preferredSkills: [skill("Docker")], minYearsExperience: 2 }),
        profile({ skills: [listed("Docker")], yearsOfExperience: 4 }),
      ),
      run(
        requirements({ requiredSkills: [skill("Go"), skill("Rust"), skill("SQL")] }),
        profile({ skills: [described("Go")] }),
      ),
      run(
        requirements({
          requiredSkills: [skill("TypeScript"), skill("PostgreSQL")],
          preferredSkills: [skill("Docker")],
        }),
        profile({ skills: [described("TypeScript"), listed("PostgreSQL")] }),
      ),
    ];
    for (const { breakdown, explanation } of cases) {
      const allowed = new Set<number>([breakdown.coverage, MIN_COVERAGE]);
      const assessedWeight = breakdown.components
        .filter((c) => c.assessable)
        .reduce((sum, c) => sum + c.weight, 0);
      for (const c of breakdown.components) {
        allowed.add(c.weight);
        if (c.assessable) {
          allowed.add(Math.round(c.score * 100));
          // The effective share: this part's weight over the weight that was assessed.
          allowed.add(Math.round((c.weight * 100) / assessedWeight));
        }
      }
      for (const list of ["required", "preferred"] as const) {
        for (const state of ["matched", "listed", "absent", "unmapped"] as const) {
          allowed.add(breakdown.skills.filter((s) => s.list === list && s.state === state).length);
        }
      }
      for (const sentence of explanation.sentences) {
        for (const n of sentence.text.match(/\d+/g) ?? []) {
          expect(allowed, sentence.text).toContain(Number(n));
        }
      }
    }
  });

  it("is deterministic and independent of the order of the profile's skills", () => {
    const a = run(EXAMPLE_A.requirements, EXAMPLE_A.profile);
    const b = run(EXAMPLE_A.requirements, {
      ...EXAMPLE_A.profile,
      skills: [...EXAMPLE_A.profile.skills].reverse(),
    });
    expect(b.explanation).toEqual(a.explanation);
    expect(b.suggestions).toEqual(a.suggestions);
    expect(run(EXAMPLE_A.requirements, EXAMPLE_A.profile)).toEqual(a);
  });
});

describe("suggestImprovements on worked example A", () => {
  const { suggestions } = run(EXAMPLE_A.requirements, EXAMPLE_A.profile);

  it("suggests the absent and the listed skills, biggest estimated gain first", () => {
    expect(
      suggestions.items.map((s) => [s.kind, s.list, s.name, s.estimate?.estimated ?? null]),
    ).toEqual([
      // Kubernetes 0 -> 1: required 2.5/3 x 50 + 7.5 + 9 + 20 = 78.2. PostgreSQL 0.5 -> 1: 2/3 x 50 + 36.5 = 69.8. GraphQL: 25 + 15 + 29 = 69.
      ["add_skill", "required", "Kubernetes", 78],
      ["describe_skill", "required", "PostgreSQL", 70],
      ["add_skill", "preferred", "GraphQL", 69],
    ]);
    expect(suggestions.items.every((s) => s.estimate?.current === 62)).toBe(true);
    expect(suggestions).toMatchObject({ unavailable: null, hiddenCount: 0 });
  });

  it("each estimate equals an independent re-score of a profile that really has the change", () => {
    const withSkill = (extra: MatchSkill, replace?: string) =>
      scoreMatch(EXAMPLE_A.requirements, {
        ...EXAMPLE_A.profile,
        skills: [...EXAMPLE_A.profile.skills.filter((s) => s.name !== replace), extra],
      }).score;
    const realistic = { level: "intermediate", yearsOfExperience: 2, evidence: null };
    expect(withSkill({ name: "Kubernetes", ...realistic })).toBe(78);
    expect(withSkill({ name: "PostgreSQL", ...realistic }, "PostgreSQL")).toBe(70);
    expect(withSkill({ name: "GraphQL", ...realistic })).toBe(69);
  });

  it("never suggests a requirement that was not compared, and never a matched one", () => {
    const keys = suggestions.items.map((s) => s.key);
    expect(keys).not.toContain("zz-inhouse");
    expect(keys).not.toContain("typescript");
    expect(keys).not.toContain("docker");
  });

  it("quotes the job sentence each requirement came from", () => {
    expect(suggestions.items[0].quote).toBe("You know Kubernetes.");
  });
});

describe("suggestImprovements ordering ties", () => {
  it("equal gains: required before preferred, then by key, whatever the job's order", () => {
    const base = { minYearsExperience: null, workMode: null } as const;
    const a = run(
      requirements({ ...base, requiredSkills: [skill("TypeScript"), skill("Rust"), skill("Go")] }),
      profile({ skills: [described("TypeScript")] }),
    );
    const b = run(
      requirements({ ...base, requiredSkills: [skill("Go"), skill("TypeScript"), skill("Rust")] }),
      profile({ skills: [described("TypeScript")] }),
    );
    expect(a.suggestions.items.map((s) => [s.key, s.estimate?.estimated])).toEqual([
      ["go", 67],
      ["rust", 67],
    ]);
    expect(b.suggestions).toEqual(a.suggestions);
  });
});

describe("suggestImprovements: counterfactual scoring is safe", () => {
  it("never changes the profile, the requirements or the breakdown it was given", () => {
    const reqs = deepFreeze(structuredClone(EXAMPLE_A.requirements));
    const prof = deepFreeze(structuredClone(EXAMPLE_A.profile));
    const breakdown = deepFreeze(scoreMatch(reqs, prof));
    const before = structuredClone(breakdown);
    expect(() =>
      suggestImprovements({ requirements: reqs, profile: prof, breakdown, score: scoreMatch }),
    ).not.toThrow();
    expect(prof).toEqual(EXAMPLE_A.profile);
    expect(breakdown).toEqual(before);
    // The real score is unchanged by having asked for suggestions.
    expect(scoreMatch(reqs, prof).score).toBe(62);
  });

  it("uses the injected scorer, on a copy with exactly one added skill", () => {
    const score = vi.fn(scoreMatch);
    const breakdown = scoreMatch(EXAMPLE_A.requirements, EXAMPLE_A.profile);
    suggestImprovements({
      requirements: EXAMPLE_A.requirements,
      profile: EXAMPLE_A.profile,
      breakdown,
      score,
    });
    expect(score).toHaveBeenCalledTimes(3);
    for (const [reqs, copy] of score.mock.calls) {
      expect(reqs).toBe(EXAMPLE_A.requirements);
      expect(copy).not.toBe(EXAMPLE_A.profile);
      expect(copy.skills).toHaveLength(EXAMPLE_A.profile.skills.length + 1);
      expect(copy.skills.slice(0, -1)).toEqual(EXAMPLE_A.profile.skills);
      expect({ ...copy, skills: [] }).toEqual({ ...EXAMPLE_A.profile, skills: [] });
    }
  });

  it("shows no estimate unless the re-score is scored and the skill really became matched", () => {
    const breakdown = scoreMatch(EXAMPLE_A.requirements, EXAMPLE_A.profile);
    const unscored = suggestImprovements({
      requirements: EXAMPLE_A.requirements,
      profile: EXAMPLE_A.profile,
      breakdown,
      score: (r, p) => ({ ...scoreMatch(r, p), status: "insufficient_information", score: null }),
    });
    expect(unscored.items.map((s) => s.estimate)).toEqual([null, null, null]);

    const unchanged = suggestImprovements({
      requirements: EXAMPLE_A.requirements,
      profile: EXAMPLE_A.profile,
      breakdown,
      score: () => breakdown, // the skill stays absent or listed
    });
    expect(unchanged.items.map((s) => s.estimate)).toEqual([null, null, null]);
  });

  it("no estimate when the current result has no score, but the suggestions remain", () => {
    const { suggestions, breakdown } = run(
      requirements({ preferredSkills: [skill("Docker"), skill("Go")], minYearsExperience: 2 }),
      profile({ skills: [listed("Docker")], yearsOfExperience: 4 }),
    );
    expect(breakdown.status).toBe("insufficient_information");
    expect(suggestions.items.map((s) => [s.name, s.estimate])).toEqual([
      ["Docker", null],
      ["Go", null],
    ]);
  });

  it("an empty profile gets no per-skill suggestions, only the reason", () => {
    const { suggestions } = run(requirements({ requiredSkills: [skill("Go")] }), profile());
    expect(suggestions).toEqual({
      unavailable: "profile_has_no_skills",
      items: [],
      hiddenCount: 0,
    });
  });

  it("no requirements: nothing to suggest", () => {
    expect(run(requirements(), EXAMPLE_A.profile).suggestions).toEqual({
      unavailable: null,
      items: [],
      hiddenCount: 0,
    });
  });

  it(`shows at most ${MAX_SUGGESTIONS} and counts the rest`, () => {
    const names = ["Java", "Kotlin", "Swift", "C", "C++", "C#", "Go", "Rust", "Ruby", "PHP"];
    const { suggestions } = run(
      requirements({ requiredSkills: names.map(skill) }),
      profile({ skills: [described("Python")] }),
    );
    expect(suggestions.items).toHaveLength(MAX_SUGGESTIONS);
    expect(suggestions.hiddenCount).toBe(names.length - MAX_SUGGESTIONS);
  });
});

describe("wording stays conditional and never claims a hiring chance", () => {
  const { explanation, suggestions } = run(EXAMPLE_A.requirements, EXAMPLE_A.profile);
  const texts = [
    ...explanation.sentences.map((s) => s.text),
    ...suggestions.items.map((s) => s.text),
  ];

  it("adding a skill is always conditional on having it", () => {
    for (const item of suggestions.items) {
      if (item.kind === "add_skill") expect(item.text).toMatch(/^If you have /);
      else expect(item.text).toMatch(/If you can back it up/);
    }
  });

  it("no text asserts the candidate has a skill or speaks of chances, probability or hiring", () => {
    for (const text of texts) {
      expect(text).not.toMatch(/probab|chance|likel|guarantee|hire|interview/i);
      // "you have" appears only as the condition "If you have".
      expect(text.replaceAll("If you have ", "")).not.toMatch(/you have/i);
    }
  });

  it("the estimate note calls it an estimate of overlap and denies a hiring chance", () => {
    expect(ESTIMATE_NOTE).toMatch(/^Estimated scores/);
    expect(ESTIMATE_NOTE).toMatch(/overlap with the stated requirements, not your chances/);
  });
});
