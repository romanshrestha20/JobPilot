import { describe, expect, it } from "vitest";
import { findSkillKeys, makeSource } from "../draft-fixtures.testkit";
import {
  type GroundedCover,
  buildGroundingContext,
  checkItem,
  groundCv,
  mentionsCandidateSkill,
  withOwnParagraph,
} from "./grounding";
import {
  type DraftSource,
  MAX_PROJECTS_SENT,
  MAX_ROLES_SENT,
  buildModelInput,
  hasUsableProfile,
  hashModelInput,
} from "./model-input";
import { PROMPT_VERSIONS, buildDraftPrompt } from "./prompt";

// ADR 0008 phase 1b: roles and projects as facts, and the grounding rules that keep them honest.

const base = makeSource();

function withEntries(
  experience: NonNullable<DraftSource["profile"]["experience"]>,
  projects: NonNullable<DraftSource["profile"]["projects"]> = [],
): DraftSource {
  return { ...base, profile: { ...base.profile, experience, projects } };
}

const internship = {
  kind: "internship",
  title: "Developer intern",
  organisation: "Brightwave Oy",
  startMonth: "2023-05",
  endMonth: "2023-08",
  description: "Built the booking API for the event site.",
  skills: ["TypeScript"],
};
const routePlanner = {
  name: "Route planner",
  startMonth: "2024-01",
  endMonth: null,
  contribution: "Wrote the routing service.",
  skills: ["PostgreSQL"],
};

const source = withEntries([internship], [routePlanner]);
const input = buildModelInput(source);
const ctx = buildGroundingContext(input, source, findSkillKeys);
const opts = { threshold: 0.5 };
const check = (text: string, cites: string[]) => checkItem({ text, cites }, ctx, opts);

describe("model input: roles and projects", () => {
  it("states each role and project, with what the candidate did as evidence", () => {
    const facts = Object.fromEntries(input.facts.map((fact) => [fact.id, fact.text]));
    expect(facts["role:1"]).toBe(
      "Internship: Developer intern at Brightwave Oy, from May 2023 to August 2023. Skills used: TypeScript",
    );
    expect(facts["evidence:role:1"]).toBe("Built the booking API for the event site.");
    expect(facts["project:1"]).toBe(
      "Project: Route planner, from January 2024 to present. Skills used: PostgreSQL",
    );
    expect(facts["evidence:project:1"]).toBe("Wrote the routing service.");
  });

  it("never sends a project's description, its link or education, even if a source carries them", () => {
    const leaky = {
      ...source,
      profile: {
        ...source.profile,
        projects: [
          {
            ...routePlanner,
            description: "DESCRIPTION-CANARY: a planner the whole team built",
            url: "https://example.com/URL-CANARY",
          },
        ],
        education: [{ institution: "EDUCATION-CANARY University" }],
      },
    } as unknown as DraftSource;
    const sent = JSON.stringify(buildModelInput(leaky));
    expect(sent).not.toMatch(/CANARY/);
    expect(sent).toContain("Wrote the routing service.");
  });

  it("leaves a profile without entries exactly as before phase 1b", () => {
    const empty = withEntries([], []);
    expect(hashModelInput(buildModelInput(empty))).toBe(hashModelInput(buildModelInput(base)));
    expect(buildModelInput(base).facts.some((fact) => /^(role|project)/.test(fact.id))).toBe(false);
  });

  it("sends a role without a description and a project without a contribution as entries only", () => {
    const facts = buildModelInput(
      withEntries(
        [{ ...internship, description: null, skills: [] }],
        [{ ...routePlanner, contribution: null, startMonth: null, skills: [] }],
      ),
    ).facts;
    expect(facts.map((fact) => fact.id).filter((id) => /role|project/.test(id))).toEqual([
      "role:1",
      "project:1",
    ]);
    expect(facts.find((fact) => fact.id === "project:1")?.text).toBe("Project: Route planner");
  });

  it("caps the roles and projects sent", () => {
    const many = buildModelInput(
      withEntries(
        Array.from({ length: 9 }, (_, i) => ({ ...internship, title: `Role ${i}` })),
        Array.from({ length: 9 }, (_, i) => ({ ...routePlanner, name: `Project ${i}` })),
      ),
    );
    expect(many.facts.filter((fact) => /^role:/.test(fact.id))).toHaveLength(MAX_ROLES_SENT);
    expect(many.facts.filter((fact) => /^project:/.test(fact.id))).toHaveLength(MAX_PROJECTS_SENT);
  });

  it("counts entries as a usable profile", () => {
    const bare = {
      headline: null,
      summary: null,
      yearsOfExperience: null,
      languages: [],
      skills: [],
    };
    expect(hasUsableProfile(bare)).toBe(false);
    expect(hasUsableProfile({ ...bare, projects: [routePlanner] })).toBe(true);
    expect(hasUsableProfile({ ...bare, experience: [internship] })).toBe(true);
  });

  it("tells the model about the new facts in a new prompt version", () => {
    expect(PROMPT_VERSIONS).toEqual({
      cv_tailoring: "draft-cv-tailoring.v8",
      cover_letter: "draft-cover-letter.v8",
    });
    const { system } = buildDraftPrompt("cover_letter", input);
    expect(system).toContain("`role:N`");
    expect(system).toContain("an internship or a volunteer role is not a job");
  });
});

describe("grounding: work evidence", () => {
  it("accepts a bullet that restates a role's evidence and names the role", () => {
    expect(
      check("Built the booking API for the event site at Brightwave Oy.", [
        "evidence:role:1",
        "role:1",
      ]),
    ).toEqual({ ok: true });
  });

  it("counts role and project evidence as evidence for CV bullets", () => {
    const grounded = groundCv(
      {
        schemaVersion: 1,
        summary: { text: "Backend engineer", cites: ["headline"] },
        bullets: [{ text: "Wrote the routing service.", cites: ["evidence:project:1"] }],
      },
      ctx,
      source,
    );
    expect(grounded?.content.bullets).toEqual([
      { text: "Wrote the routing service.", cites: ["evidence:project:1"] },
    ]);
  });

  it("lets a role's evidence name its own role, and nothing else", () => {
    expect(
      check("Built the booking API for the event site during my internship at Brightwave Oy.", [
        "evidence:role:1",
      ]),
    ).toEqual({ ok: true });
    expect(check("Wrote the routing service for Route planner.", ["evidence:project:1"])).toEqual({
      ok: true,
    });
    // Skill evidence brings in no entry.
    expect(
      check("Built REST APIs in TypeScript for a payments service at Brightwave Oy.", [
        "evidence:1",
      ]),
    ).toEqual({ ok: false, reason: "unsupported_name" });
  });

  it("falls back to the most recent role for a CV summary when there is no summary or headline", () => {
    const bare = withEntries([{ ...internship, kind: "job", title: "IT support assistant" }]);
    bare.profile = { ...bare.profile, headline: null, summary: null };
    const bareCtx = buildGroundingContext(buildModelInput(bare), bare, findSkillKeys);
    const grounded = groundCv(
      {
        schemaVersion: 1,
        summary: { text: "Seasoned IT leader with 10 years at Brightwave Oy.", cites: ["role:1"] },
        bullets: [],
      },
      bareCtx,
      bare,
    );
    expect(grounded?.ownSummary).toBe(true);
    expect(grounded?.content.summary).toEqual({
      text: "IT support assistant at Brightwave Oy, from May 2023 to August 2023. Skills used: TypeScript.",
      cites: ["role:1"],
    });
  });
});

describe("grounding: a skill named next to a piece of work must be tied to it", () => {
  it("accepts a skill the candidate linked to the role or project", () => {
    expect(check("Built the booking API in TypeScript.", ["evidence:role:1", "role:1"])).toEqual({
      ok: true,
    });
    expect(
      check("Wrote the routing service with PostgreSQL.", ["evidence:project:1", "project:1"]),
    ).toEqual({ ok: true });
  });

  it("rejects a skill attached to work its facts do not tie it to (the GraphQL finding)", () => {
    // Docker is the candidate's skill, but nothing they wrote ties it to the booking API.
    expect(
      check("Built the booking API with Docker.", ["evidence:role:1", "role:1", "skill:3"]),
    ).toEqual({ ok: false, reason: "unlinked_skill" });
    expect(
      check("Built the booking API for the event site using TypeScript and Docker.", [
        "evidence:role:1",
        "role:1",
        "skill:3",
      ]),
    ).toEqual({ ok: false, reason: "unlinked_skill" });
  });

  it("keeps a list after a comma attached to the work", () => {
    expect(
      check("Built the booking API in TypeScript, Docker and PostgreSQL.", [
        "evidence:role:1",
        "role:1",
        "skill:2",
        "skill:3",
      ]),
    ).toEqual({ ok: false, reason: "unlinked_skill" });
  });

  it("accepts a skill stated in its own clause, apart from the work", () => {
    expect(
      check(
        "I have intermediate skills in Docker, and I built the booking API for the event site.",
        ["skill:3", "evidence:role:1"],
      ),
    ).toEqual({ ok: true });
  });

  it("accepts the skill whose own evidence is cited, as before", () => {
    expect(
      check("Built REST APIs in TypeScript for a payments service.", ["evidence:1", "skill:1"]),
    ).toEqual({ ok: true });
  });

  it("accepts a tie the candidate wrote in uncited evidence about the same work", () => {
    // The PostgreSQL evidence names "schemas"; a TypeScript evidence citation alone does not.
    const own = makeSource({
      profile: {
        ...base.profile,
        skills: [
          {
            name: "TypeScript",
            key: "typescript",
            level: null,
            yearsOfExperience: null,
            evidence: "Wrote typed clients for the payments service.",
          },
          {
            name: "PostgreSQL",
            key: "postgresql",
            level: null,
            yearsOfExperience: null,
            evidence: "Designed PostgreSQL schemas for the payments service.",
          },
        ],
      },
    });
    const ownCtx = buildGroundingContext(buildModelInput(own), own, findSkillKeys);
    expect(
      checkItem(
        { text: "Wrote typed clients for the PostgreSQL payments service.", cites: ["evidence:1"] },
        ownCtx,
        opts,
      ),
    ).toEqual({ ok: true });
  });
});

describe("grounding: employment wording next to a role", () => {
  it("does not let an internship become a job", () => {
    expect(
      check("In my job at Brightwave Oy I built the booking API for the event site.", [
        "role:1",
        "evidence:role:1",
      ]),
    ).toEqual({ ok: false, reason: "unsupported_claim" });
    expect(
      check("Built the booking API for the event site in a full-time position at Brightwave Oy.", [
        "role:1",
        "evidence:role:1",
      ]),
    ).toEqual({ ok: false, reason: "unsupported_claim" });
  });

  it("accepts the word when the role is a job", () => {
    const jobSource = withEntries([{ ...internship, kind: "job", title: "Developer" }]);
    const jobCtx = buildGroundingContext(buildModelInput(jobSource), jobSource, findSkillKeys);
    expect(
      checkItem(
        {
          text: "In my job at Brightwave Oy I built the booking API for the event site.",
          cites: ["role:1", "evidence:role:1"],
        },
        jobCtx,
        opts,
      ),
    ).toEqual({ ok: true });
  });

  it("leaves sentences that cite no role alone", () => {
    expect(
      check("I am applying for the Senior Backend Engineer position at Acme Oy.", ["headline"]),
    ).not.toEqual({ ok: false, reason: "unsupported_claim" });
  });
});

describe("grounding: personal work needs the entry's own evidence", () => {
  const noContribution = withEntries(
    [{ ...internship, description: null }],
    [{ ...routePlanner, contribution: null }],
  );
  const bareCtx = buildGroundingContext(
    buildModelInput(noContribution),
    noContribution,
    findSkillKeys,
  );
  const checkBare = (text: string, cites: string[]) => checkItem({ text, cites }, bareCtx, opts);
  const claim = { ok: false, reason: "unsupported_claim" };

  it("does not let a project without a contribution support a claim of personal work", () => {
    expect(checkBare("Built the Route planner with PostgreSQL.", ["project:1"])).toEqual(claim);
    expect(checkBare("I built the planner.", ["project:1"])).toEqual(claim);
  });

  it("does not let the project fact stand in for a contribution that was not cited", () => {
    expect(check("Built the Route planner with PostgreSQL.", ["project:1"])).toEqual(claim);
  });

  it("does not let other work's evidence stand in for the project's contribution", () => {
    expect(
      check("Built REST APIs in TypeScript for the Route planner.", ["evidence:1", "project:1"]),
    ).toEqual(claim);
  });

  it("still allows stating the project, and a claim from its contribution", () => {
    expect(
      checkBare("I worked on the Route planner project with PostgreSQL.", ["project:1"]),
    ).toEqual({ ok: true });
    expect(check("Wrote the routing service for Route planner.", ["evidence:project:1"])).toEqual({
      ok: true,
    });
  });

  it("leaves a sentence alone when the item cites a project the sentence does not name", () => {
    expect(
      check("Built REST APIs in TypeScript for a payments service.", [
        "evidence:1",
        "skill:1",
        "project:1",
      ]),
    ).toEqual({ ok: true });
  });

  it("applies the same rule to a role without a description", () => {
    expect(checkBare("Developed software at Brightwave Oy.", ["role:1"])).toEqual(claim);
    expect(checkBare("I was a Developer intern at Brightwave Oy.", ["role:1"])).toEqual({
      ok: true,
    });
  });

  it("allows saying when the entry was (a false rejection found on saved real-model answers)", () => {
    expect(
      checkBare("I have been working as a Developer intern at Brightwave Oy since May 2023.", [
        "role:1",
      ]),
    ).toEqual({ ok: true });
  });
});

describe("grounding: a tie through other evidence needs more than one shared word", () => {
  it("does not tie a skill to work through one common word", () => {
    const own = makeSource({
      profile: {
        ...base.profile,
        skills: [
          {
            name: "TypeScript",
            key: "typescript",
            level: null,
            yearsOfExperience: null,
            evidence: "Wrote typed clients for the billing service.",
          },
          {
            name: "PostgreSQL",
            key: "postgresql",
            level: null,
            yearsOfExperience: null,
            evidence: "Designed PostgreSQL schemas for the inventory service.",
          },
        ],
      },
    });
    const ownCtx = buildGroundingContext(buildModelInput(own), own, findSkillKeys);
    expect(
      checkItem(
        { text: "Wrote typed clients for the PostgreSQL billing service.", cites: ["evidence:1"] },
        ownCtx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "unlinked_skill" });
  });
});

describe("grounding: findings from holdout 5", () => {
  const thin = withEntries([], [{ ...routePlanner, contribution: null }]);
  const thinCtx = buildGroundingContext(buildModelInput(thin), thin, findSkillKeys);
  const claim = { ok: false, reason: "unsupported_claim" };

  it("checks a project the sentence names without citing it", () => {
    expect(
      checkItem(
        { text: "I used my skills to create a route planner.", cites: ["headline"] },
        thinCtx,
        opts,
      ),
    ).toEqual(claim);
  });

  it("does not let a current role be called previous", () => {
    const current = withEntries([{ ...internship, endMonth: null }]);
    const currentCtx = buildGroundingContext(buildModelInput(current), current, findSkillKeys);
    const text = "In my previous role at Brightwave Oy I built the booking API for the event site.";
    const cites = ["role:1", "evidence:role:1"];
    expect(checkItem({ text, cites }, currentCtx, opts)).toEqual(claim);
    expect(check(text, cites)).toEqual({ ok: true });
  });

  it("rejects a sentence that is only a length of experience", () => {
    expect(check("With 5 years of professional experience.", ["years"])).toEqual({
      ok: false,
      reason: "not_grounded",
    });
  });

  it("does not call a beginner skill proficient", () => {
    const beginner = makeSource({
      profile: {
        ...base.profile,
        skills: [
          {
            name: "Python",
            key: "python",
            level: "beginner",
            yearsOfExperience: 1,
            evidence: null,
          },
          { name: "SQL", key: "sql", level: "intermediate", yearsOfExperience: 3, evidence: null },
        ],
      },
    });
    const levelCtx = buildGroundingContext(buildModelInput(beginner), beginner, findSkillKeys);
    const item = (text: string) =>
      checkItem({ text, cites: ["skill:1", "skill:2"] }, levelCtx, opts);
    expect(item("I am proficient in SQL and Python.")).toEqual(claim);
    expect(item("I am proficient in SQL.")).not.toEqual(claim);
  });
});

describe("withOwnParagraph: a letter that says nothing of the candidate's work", () => {
  const letter = (texts: string[]) =>
    ({
      content: {
        schemaVersion: 1,
        kind: "cover_letter",
        greeting: "",
        closing: "",
        paragraphs: texts.map((text) => ({ text, cites: ["headline"] })),
      },
      dropped: 0,
      itemsDropped: 0,
    }) as unknown as GroundedCover;
  const opener = "I am applying for the Senior Backend Engineer role at Acme Oy.";
  const named = (c: typeof ctx) => (text: string) => mentionsCandidateSkill(text, c);

  it("adds a role's evidence even when a skill is named", () => {
    const result = withOwnParagraph(
      letter([`${opener} I have TypeScript skills.`]),
      ctx,
      named(ctx),
    );
    expect(result.ownParagraph).toBe(true);
    expect(result.content.paragraphs[1].text).toContain("REST APIs");
  });

  it("states the role when there is no evidence at all", () => {
    const bare = withEntries([{ ...internship, description: null, skills: [] }]);
    bare.profile = { ...bare.profile, headline: null, summary: null, skills: [] };
    const bareCtx = buildGroundingContext(buildModelInput(bare), bare, findSkillKeys);
    const result = withOwnParagraph(letter([opener]), bareCtx, named(bareCtx));
    expect(result.content.paragraphs[1]).toEqual({
      text: "Internship as Developer intern at Brightwave Oy, from May 2023 to August 2023.",
      cites: ["role:1"],
    });
  });

  it("leaves a letter that already restates evidence", () => {
    const kept = letter([opener, "I built the booking API for the event site."]);
    expect(withOwnParagraph(kept, ctx, named(ctx))).toBe(kept);
  });
});
