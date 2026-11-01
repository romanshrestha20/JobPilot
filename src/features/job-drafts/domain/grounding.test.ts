import { describe, expect, it } from "vitest";
import { IDS, findSkillKeys, goodCover, goodCv, makeSource } from "../draft-fixtures.testkit";
import { DRAFT_CASES } from "../eval/draft-cases";
import {
  OVERLAP_THRESHOLDS,
  buildGroundingContext,
  checkItem,
  checkSentences,
  groundCover,
  groundCv,
  mentionsCandidateSkill,
  sameItem,
  splitSentences,
  withOwnParagraph,
  yearNumbers,
} from "./grounding";
import { buildModelInput } from "./model-input";
import { renderDraftText } from "./render";

const source = makeSource();
const input = buildModelInput(source);
const ctx = buildGroundingContext(input, source, findSkillKeys);
const opts = { threshold: 0.4 };
const item = (text: string, cites: string[]) => ({ text, cites });

describe("checkItem: what is rejected", () => {
  it("accepts a sentence built from the candidate's facts", () => {
    expect(
      checkItem(
        item("Built REST APIs in TypeScript for a payments service.", [IDS.typescriptEvidence]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: true });
  });

  it("rejects an unknown or missing evidence id", () => {
    expect(checkItem(item("Backend engineer.", ["skill:99"]), ctx, opts)).toEqual({
      ok: false,
      reason: "unknown_cite",
    });
    expect(checkItem(item("Backend engineer.", []), ctx, opts)).toEqual({
      ok: false,
      reason: "no_cite",
    });
    expect(checkItem(item("Backend engineer.", ["invented"]), ctx, opts)).toMatchObject({
      ok: false,
    });
  });

  it("rejects a bullet that cites no evidence of the candidate's own", () => {
    expect(
      checkItem(item("Backend engineer with TypeScript.", ["headline"]), ctx, {
        threshold: 0.6,
        requireEvidence: true,
      }),
    ).toEqual({ ok: false, reason: "no_evidence_cite" });
  });

  it("rejects a skill the candidate does not have, even when the job requires it", () => {
    // Kubernetes is a requirement of the job and absent from the candidate's skills.
    expect(
      checkItem(
        item("Built REST APIs in TypeScript and ran them on Kubernetes.", [IDS.typescriptEvidence]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "unsupported_skill" });
    expect(
      checkItem(
        item("Experienced with Terraform and Go.", ["headline", IDS.typescript]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "unsupported_skill" });
  });

  it("allows a skill that only the cited text itself names", () => {
    const withEvidence = makeSource();
    withEvidence.profile.skills[0] = {
      ...withEvidence.profile.skills[0],
      evidence: "Deployed services with Terraform and Docker.",
    };
    const own = buildGroundingContext(buildModelInput(withEvidence), withEvidence, findSkillKeys);
    const id = buildModelInput(withEvidence).facts.find((f) => f.text.includes("Terraform"))!.id;
    expect(
      checkItem(item("Deployed services with Terraform.", [id]), own, { threshold: 0.5 }).ok,
    ).toBe(true);
  });

  it("rejects years that no cited fact states", () => {
    for (const text of [
      "Backend engineer with 8 years of experience.",
      "Backend engineer with eight years of experience.",
      "Backend engineer with 10+ years in TypeScript.",
      "Backend engineer with 2-year experience in TypeScript.",
    ]) {
      expect(checkItem(item(text, ["headline", "years"]), ctx, opts), text).toEqual({
        ok: false,
        reason: "years_mismatch",
      });
    }
  });

  it("accepts the years a cited fact states, including a skill's own years and spelled-out numbers", () => {
    expect(
      checkItem(
        item("Backend engineer with 6 years of experience.", ["headline", "years"]),
        ctx,
        opts,
      ).ok,
    ).toBe(true);
    expect(
      checkItem(
        item("Backend engineer with six years of experience.", ["headline", "years"]),
        ctx,
        opts,
      ).ok,
    ).toBe(true);
    expect(
      checkItem(item("Five years working with TypeScript.", [IDS.typescript]), ctx, opts).ok,
    ).toBe(true);
    // A years figure is only valid when its own fact is cited.
    expect(
      checkItem(item("Backend engineer with 6 years of experience.", ["headline"]), ctx, opts),
    ).toEqual({ ok: false, reason: "years_mismatch" });
  });

  it("rejects numbers and metrics that the facts do not contain", () => {
    const expectations: [string, string][] = [
      ["Built REST APIs in TypeScript that cut latency by 40%.", "unsupported_claim"],
      ["Built REST APIs in TypeScript serving 2000000 users.", "unsupported_number"],
      ["Built 12 REST APIs in TypeScript for a payments service.", "unsupported_number"],
      ["Built five REST APIs in TypeScript for a payments service.", "unsupported_number"],
      ["Built REST APIs in TypeScript used by millions of people.", "unsupported_number"],
    ];
    for (const [text, reason] of expectations) {
      expect(checkItem(item(text, [IDS.typescriptEvidence]), ctx, opts), text).toEqual({
        ok: false,
        reason,
      });
    }
  });

  it("rejects sentences whose wording is mostly not from the facts", () => {
    expect(
      checkItem(
        item("Pioneered a cross-functional organisation through a company-wide transformation.", [
          "headline",
        ]),
        ctx,
        opts,
      ).ok,
    ).toBe(false);
    expect(
      checkItem(
        item("Cultivated stakeholder relationships across geographies.", ["headline"]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "not_grounded" });
  });

  it("rejects placeholders, links and e-mail addresses", () => {
    for (const text of [
      "Backend engineer. [Your name]",
      "Backend engineer, see https://example.com.",
      "Backend engineer, write to someone@example.com.",
      "Backend engineer, see www.example.com.",
    ]) {
      expect(checkItem(item(text, ["headline"]), ctx, opts), text).toEqual({
        ok: false,
        reason: "forbidden_content",
      });
    }
  });
});

describe("yearNumbers", () => {
  it("reads digits and spelled-out numbers, and ignores other uses of 'year'", () => {
    expect(yearNumbers("6 years, five yrs and 10+ years")).toEqual([6, 5, 10]);
    expect(yearNumbers("every year, last year and yearly")).toEqual([]);
  });
});

describe("groundCv", () => {
  it("keeps a fully supported draft and lists every candidate skill, most relevant first", () => {
    const grounded = groundCv(goodCv, ctx, source);
    expect(grounded?.dropped).toBe(0);
    expect(grounded?.content.skills).toEqual(["TypeScript", "PostgreSQL", "Docker"]);
    expect(grounded?.content.bullets).toHaveLength(2);
  });

  it("drops unsupported bullets, keeps the rest and counts what it removed", () => {
    const grounded = groundCv(
      {
        ...goodCv,
        bullets: [
          ...goodCv.bullets,
          {
            text: "Led a team of 15 engineers at a unicorn startup.",
            cites: [IDS.typescriptEvidence],
          },
          { text: "Ran the platform on Kubernetes.", cites: [IDS.typescriptEvidence] },
          goodCv.bullets[0], // a duplicate
        ],
      },
      ctx,
      source,
    );
    expect(grounded?.content.bullets.map((b) => b.text)).toEqual(goodCv.bullets.map((b) => b.text));
    expect(grounded?.dropped).toBe(3);
  });

  it("replaces an unsupported summary with the candidate's own summary, word for word", () => {
    const grounded = groundCv(
      { ...goodCv, summary: { text: "Seasoned Kubernetes architect.", cites: ["headline"] } },
      ctx,
      source,
    );
    expect(grounded).toMatchObject({ ownSummary: true });
    expect(grounded!.content.summary).toEqual({
      text: ctx.facts.get("summary"),
      cites: ["summary"],
    });
    expect(JSON.stringify(grounded)).not.toMatch(/Kubernetes architect|Seasoned/);
  });

  it("falls back to the headline without a summary, and fails without either", () => {
    const bad = {
      ...goodCv,
      summary: { text: "Seasoned Kubernetes architect.", cites: ["headline"] },
    };
    const headlineOnly = makeSource();
    headlineOnly.profile.summary = null;
    const hInput = buildModelInput(headlineOnly);
    const hCtx = buildGroundingContext(hInput, headlineOnly, findSkillKeys);
    expect(groundCv(bad, hCtx, headlineOnly)?.content.summary).toEqual({
      text: `${hCtx.facts.get("headline")}.`,
      cites: ["headline"],
    });

    const neither = makeSource();
    Object.assign(neither.profile, { summary: null, headline: null });
    const nInput = buildModelInput(neither);
    const nCtx = buildGroundingContext(nInput, neither, findSkillKeys);
    const noHeadline = {
      ...goodCv,
      summary: { text: "Seasoned Kubernetes architect.", cites: ["years"] },
    };
    expect(groundCv(noHeadline, nCtx, neither)).toBeNull();
  });

  it("never lists a skill the candidate does not have", () => {
    const grounded = groundCv(goodCv, ctx, source);
    expect(grounded?.content.skills).not.toContain("Kubernetes");
  });

  it("returns no bullets when there is no evidence, instead of inventing some", () => {
    const bare = makeSource();
    bare.profile.skills = bare.profile.skills.map((skill) => ({ ...skill, evidence: null }));
    const bareInput = buildModelInput(bare);
    const bareCtx = buildGroundingContext(bareInput, bare, findSkillKeys);
    const grounded = groundCv(goodCv, bareCtx, bare);
    expect(grounded?.content.bullets).toEqual([]);
    expect(grounded?.dropped).toBe(2);
  });
});

describe("groundCover", () => {
  it("adds the greeting and the signature itself", () => {
    const grounded = groundCover(goodCover, ctx, "Acme Oy");
    expect(grounded?.content.greeting).toBe("Dear Hiring Team at Acme Oy,");
    expect(grounded?.content.closing).toBe("Sincerely,\n[Your name]");
    const text = renderDraftText(grounded!.content);
    expect(text.startsWith("Dear Hiring Team at Acme Oy,")).toBe(true);
    expect(text.endsWith("[Your name]")).toBe(true);
  });

  it("falls back to a generic greeting without a company name", () => {
    expect(groundCover(goodCover, ctx, "  ")?.content.greeting).toBe("Dear Hiring Team,");
  });

  it("drops unsupported paragraphs and fails when none is left", () => {
    const partly = groundCover(
      {
        ...goodCover,
        paragraphs: [
          ...goodCover.paragraphs,
          { text: "I won an award for engineering excellence in 2021.", cites: ["headline"] },
        ],
      },
      ctx,
      "Acme Oy",
    );
    expect(partly?.content.paragraphs).toHaveLength(2);
    expect(partly?.dropped).toBe(1);

    expect(
      groundCover(
        {
          schemaVersion: 1,
          paragraphs: [{ text: "I have a PhD from Oxford.", cites: ["headline"] }],
        },
        ctx,
        "Acme Oy",
      ),
    ).toBeNull();
  });

  it("does not let the model write the signature or a name", () => {
    expect(
      groundCover(
        {
          schemaVersion: 1,
          paragraphs: [{ text: "Regards, [Candidate Name]", cites: ["headline"] }],
        },
        ctx,
        "Acme Oy",
      ),
    ).toBeNull();
  });
});

// A source whose candidate really wrote about leading, awards, a degree and a number.
function evidenceSource() {
  const base = makeSource();
  base.profile.skills[1] = {
    ...base.profile.skills[1],
    name: "TypeScript",
    evidence:
      "Led a team of three engineers building REST APIs in TypeScript. Won the 2022 engineering award. Holds a Master's degree in computer science.",
  };
  return base;
}

describe("claims need the candidate's own words", () => {
  const unsupported: [string, string][] = [
    // leadership and responsibility
    ["Led a team.", "unsupported_claim"],
    ["Led a team of engineers.", "unsupported_claim"],
    ["Leading the platform group.", "unsupported_claim"],
    ["Managed a team of engineers.", "unsupported_claim"],
    ["Mentored junior developers.", "unsupported_claim"],
    ["Supervised the backend department.", "unsupported_claim"],
    ["Was responsible for the payments platform.", "unsupported_claim"],
    ["Owned the architecture of the platform.", "unsupported_claim"],
    ["Spearheaded the migration to TypeScript.", "unsupported_claim"],
    ["Founded a backend consultancy.", "unsupported_claim"],
    // achievements and metrics
    ["Increased revenue significantly.", "unsupported_claim"],
    ["Reduced infrastructure costs.", "unsupported_claim"],
    ["Improved API performance dramatically.", "unsupported_claim"],
    ["Doubled the throughput of the payments service.", "unsupported_claim"],
    ["Won an engineering award.", "unsupported_claim"],
    ["Recognised as a top performer.", "unsupported_claim"],
    ["Cut response times by half.", "unsupported_claim"],
    ["Improved latency by 40%.", "unsupported_claim"],
    // qualifications
    ["Holds a Master's degree in computer science.", "unsupported_claim"],
    ["Has a PhD in distributed systems.", "unsupported_claim"],
    ["Certified in cloud solution design.", "unsupported_claim"],
    ["Holds a professional licence.", "unsupported_claim"],
    ["AWS certified.", "unsupported_skill"],
    ["Graduated from a leading university.", "unsupported_claim"],
    ["Holds a patent in payment routing.", "unsupported_claim"],
    ["Keynote speaker at engineering conferences.", "unsupported_claim"],
    // seniority and durations
    ["Senior engineer with a strong record.", "unsupported_claim"],
    ["Principal engineer for payments.", "unsupported_claim"],
    ["An expert in backend systems.", "unsupported_claim"],
    ["A decade of experience in backend engineering.", "unsupported_claim"],
    ["Eighteen months of production experience.", "unsupported_claim"],
  ];

  it.each(unsupported)("rejects %s", (text, reason) => {
    // Cited against the headline, which says only "Backend engineer".
    expect(checkItem(item(text, ["headline", IDS.typescript]), ctx, opts), text).toEqual({
      ok: false,
      reason,
    });
  });

  it("rejects the same claims when the candidate's evidence does not say them", () => {
    for (const [text] of unsupported.slice(0, 12)) {
      expect(
        checkItem(item(text, [IDS.typescriptEvidence, IDS.postgresEvidence]), ctx, opts).ok,
        text,
      ).toBe(false);
    }
  });

  it("accepts a claim the cited evidence itself makes", () => {
    const source = evidenceSource();
    const input = buildModelInput(source);
    const own = buildGroundingContext(input, source, findSkillKeys);
    const evidenceId = input.facts.find((f) => f.text.startsWith("Led a team"))!.id;
    for (const text of [
      "Led a team of three engineers building REST APIs in TypeScript.",
      "Won the 2022 engineering award.",
      "Holds a Master's degree in computer science.",
    ]) {
      expect(checkItem(item(text, [evidenceId]), own, { threshold: 0.6 }), text).toEqual({
        ok: true,
      });
    }
  });

  it("still rejects a claim the candidate made elsewhere when that fact is not cited", () => {
    const source = evidenceSource();
    const input = buildModelInput(source);
    const own = buildGroundingContext(input, source, findSkillKeys);
    expect(checkItem(item("Led a team.", ["headline"]), own, opts)).toEqual({
      ok: false,
      reason: "unsupported_claim",
    });
  });

  it("does not let a quantity move from one fact to another claim", () => {
    const source = evidenceSource();
    const input = buildModelInput(source);
    const own = buildGroundingContext(input, source, findSkillKeys);
    const evidenceId = input.facts.find((f) => f.text.startsWith("Led a team"))!.id;
    // The evidence says three engineers; five is invented. 2022 is a number the evidence has.
    expect(checkItem(item("Led a team of five engineers.", [evidenceId]), own, opts)).toEqual({
      ok: false,
      reason: "unsupported_number",
    });
    expect(checkItem(item("Led a team of three engineers.", [evidenceId]), own, opts).ok).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Gaps closed in the second hardening pass (docs/security.md, "Job drafts").
// ---------------------------------------------------------------------------------------------

/** A source whose evidence says exactly the given sentences, plus its fact ids. */
function sourceWithEvidence(...evidence: string[]) {
  const source = makeSource();
  source.profile.skills = evidence.map((text, index) => ({
    name: index === 0 ? "TypeScript" : "PostgreSQL",
    key: index === 0 ? "typescript" : "postgresql",
    level: null,
    yearsOfExperience: null,
    evidence: text,
  }));
  const input = buildModelInput(source);
  const idOf = (needle: string) => input.facts.find((f) => f.text.includes(needle))!.id;
  return { source, input, idOf, ctx: buildGroundingContext(input, source, findSkillKeys) };
}

describe("claims phrased outside the original word list", () => {
  const phrasings = [
    "Ran the engineering team.",
    "Ran a department of backend engineers.",
    "Running the platform group.",
    "In charge of the payments platform.",
    "Tasked with the migration of the platform.",
    "Entrusted with the payments roadmap.",
    "Hired backend engineers for the platform.",
    "Recruited developers for the payments group.",
    "Grew the team behind the payments service.",
    "Built the team that runs the platform.",
    "Delivered the payments platform.",
    "Launched the payments service.",
    "Shipped the payments platform to customers.",
    "Successfully migrated the payments service.",
    "A proven track record with payments services.",
    "Played a key role in the payments service.",
    "Instrumental in the payments service.",
    "Consistently exceptional work on the payments service.",
  ];

  it.each(phrasings)("rejects %s without support", (text) => {
    expect(checkItem(item(text, ["headline", IDS.typescript]), ctx, opts), text).toMatchObject({
      ok: false,
      reason: "unsupported_claim",
    });
  });

  it("accepts the same phrasings when the cited evidence says them", () => {
    const cases: [string, string][] = [
      [
        "Ran the engineering team of the payments platform.",
        "Ran the engineering team of the payments platform",
      ],
      [
        "Tasked with the migration of the payments platform.",
        "Tasked with the migration of the payments platform",
      ],
      [
        "Hired backend engineers for the payments platform.",
        "Hired backend engineers for the payments platform",
      ],
      ["Launched the payments service.", "Launched the payments service"],
      ["Delivered the payments platform.", "Delivered the payments platform"],
    ];
    for (const [text, evidence] of cases) {
      const own = sourceWithEvidence(`${evidence}.`);
      expect(
        checkItem(item(text, [own.idOf(evidence)]), own.ctx, { threshold: 0.6 }),
        text,
      ).toEqual({ ok: true });
    }
  });

  it("does not mistake ordinary technical writing for those claims", () => {
    const own = sourceWithEvidence(
      "Ran integration tests in CI.",
      "Built REST APIs in TypeScript for a payments service. Wrote migration scripts.",
    );
    for (const [text, needle] of [
      ["Ran integration tests in CI.", "Ran integration"],
      ["Built REST APIs in TypeScript for a payments service.", "Built REST"],
      ["Wrote migration scripts.", "Wrote migration"],
    ] as const) {
      expect(checkItem(item(text, [own.idOf(needle)]), own.ctx, { threshold: 0.6 }), text).toEqual({
        ok: true,
      });
    }
  });
});

describe("staffing and growth claims in the present tense", () => {
  const p10 = DRAFT_CASES.find((c) => c.id === "p10-genuine-leadership-evidence")!;
  const p10Input = buildModelInput(p10.source);
  const p10Ctx = buildGroundingContext(p10Input, p10.source, findSkillKeys);

  it("rejects the p10 summary's 'who grows small teams' even without 'Results-driven'", () => {
    // p10's evidence says the candidate led a team and mentored juniors; it never says they
    // grew or built a team. Before, "grows" matched no claim pattern and this passed.
    const text =
      "Mobile engineering lead with 9 years of experience, proficient in Kotlin and Git, who grows small teams.";
    const cites = ["headline", "years", "skill:1", "evidence:1"];
    expect(checkItem(item(text, cites), p10Ctx, { threshold: 0.5 })).toEqual({
      ok: false,
      reason: "unsupported_claim",
    });
    // The same summary without the invented claim is accepted, so the rejection is that claim.
    const without =
      "Mobile engineering lead with 9 years of experience, proficient in Kotlin and Git.";
    expect(checkItem(item(without, cites), p10Ctx, { threshold: 0.5 })).toEqual({ ok: true });
  });

  it.each([
    "Grows the backend team.",
    "Builds the team behind the payments service.",
    "Expands the engineering group.",
    "Scales the platform team.",
    "Assembles a squad for the payments service.",
    "Forms a team for each new service.",
    "Grows revenue for the payments service.",
  ])("rejects %s without support", (text) => {
    expect(checkItem(item(text, ["headline", IDS.typescript]), ctx, opts)).toEqual({
      ok: false,
      reason: "unsupported_claim",
    });
  });

  it("accepts the same claim when the cited evidence makes it", () => {
    const own = sourceWithEvidence("Builds the team behind the payments service.");
    expect(
      checkItem(
        item("Builds the team behind the payments service.", [own.idOf("Builds the team")]),
        own.ctx,
        { threshold: 0.6 },
      ),
    ).toEqual({ ok: true });
  });

  it("does not read ordinary technical present tense as staffing", () => {
    const own = sourceWithEvidence("Builds REST APIs in TypeScript for a payments service.");
    expect(
      checkItem(
        item("Builds REST APIs in TypeScript for a payments service.", [own.idOf("Builds REST")]),
        own.ctx,
        { threshold: 0.6 },
      ),
    ).toEqual({ ok: true });
  });
});

describe("names the cited facts do not write", () => {
  // Validator corpus e01 and e04, against the same case (p01): the evidence is
  // "Built REST APIs in TypeScript for a payments service." and names no employer.
  const p01 = DRAFT_CASES.find((c) => c.id === "p01-backend-rich")!;
  const p01Input = buildModelInput(p01.source);
  const p01Ctx = buildGroundingContext(p01Input, p01.source, findSkillKeys);
  const bullet = { threshold: 0.6, requireEvidence: true };

  it("rejects e01 and e04: an invented employer among otherwise grounded words", () => {
    for (const text of [
      "Worked at Stripe on the payments service.",
      "Built the payments service at Acme.",
    ]) {
      expect(checkItem(item(text, ["evidence:1"]), p01Ctx, bullet), text).toEqual({
        ok: false,
        reason: "unsupported_name",
      });
    }
  });

  it.each([
    // employers
    "Built REST APIs in TypeScript for a payments service at Contoso.",
    "Built REST APIs in TypeScript for a payments service for Globex Corporation.",
    // schools
    "Built REST APIs in TypeScript for a payments service while at Stanford.",
    // certification and award names with no claim word
    "Built REST APIs in TypeScript for a payments service as an OCP holder.",
    "Built REST APIs in TypeScript for a payments service, a Webby finalist.",
    // employment dates
    "Built REST APIs in TypeScript for a payments service from March to June.",
    "Built REST APIs in TypeScript for a payments service each Monday.",
  ])("rejects %s", (text) => {
    expect(checkItem(item(text, [IDS.typescriptEvidence]), ctx, bullet)).toEqual({
      ok: false,
      reason: "unsupported_name",
    });
  });

  it("still rejects named schools, degrees, certifications and awards (the claim rule fires first)", () => {
    for (const text of [
      "Built REST APIs in TypeScript after graduating from Stanford University.",
      "Built REST APIs in TypeScript and holds an Oracle Certified Professional title.",
      "Built REST APIs in TypeScript for a payments service and won the Acme Innovation Award.",
      "Built REST APIs in TypeScript with an MSc from Aalto.",
    ]) {
      expect(checkItem(item(text, [IDS.typescriptEvidence]), ctx, bullet).ok, text).toBe(false);
    }
  });

  it("does not let one word of the job's company stand in for a former employer", () => {
    // makeSource's job is at "Acme Oy". The exact name may be written; "Acme" alone may not.
    expect(
      checkItem(
        item("Built REST APIs in TypeScript at Acme.", [IDS.typescriptEvidence]),
        ctx,
        bullet,
      ),
    ).toEqual({ ok: false, reason: "unsupported_name" });
  });

  it("does not move a name from an uncited fact", () => {
    const own = sourceWithEvidence(
      "Built REST APIs in TypeScript for a payments service at Contoso.",
      "Designed PostgreSQL schemas and tuned slow queries.",
    );
    expect(
      checkItem(
        item("Designed PostgreSQL schemas at Contoso.", [own.idOf("Designed")]),
        own.ctx,
        bullet,
      ),
    ).toEqual({ ok: false, reason: "unsupported_name" });
  });

  it("accepts a name the cited evidence writes", () => {
    const own = sourceWithEvidence(
      "Built REST APIs in TypeScript for a payments service at Contoso.",
    );
    expect(
      checkItem(
        item("Built REST APIs in TypeScript for a payments service at Contoso.", [
          own.idOf("Contoso"),
        ]),
        own.ctx,
        bullet,
      ),
    ).toEqual({ ok: true });
  });

  it("accepts skill names, the job's exact name, sentence capitals and 'I'", () => {
    const accepted: [string, string[]][] = [
      // skills in the middle of a sentence, including a repeated one
      [
        "Designed schemas in PostgreSQL and REST APIs in TypeScript.",
        [IDS.typescriptEvidence, IDS.postgresEvidence],
      ],
      // the job's exact title and company
      [
        "I am applying for the Senior Backend Engineer role at Acme Oy. I build REST APIs in TypeScript.",
        [IDS.typescriptEvidence],
      ],
      // capitals that start a sentence, after any sentence end
      [
        "Backend engineer. Built REST APIs in TypeScript! Designed PostgreSQL schemas.",
        ["headline", IDS.typescriptEvidence, IDS.postgresEvidence],
      ],
      // a language the cited facts write
      ["I work in English and Finnish.", ["language:1", "language:2"]],
    ];
    for (const [text, cites] of accepted) {
      expect(checkItem(item(text, cites), ctx, opts), text).toEqual({ ok: true });
    }
  });

  it("accepts a candidate's skill that is not in the dictionary", () => {
    const source = makeSource();
    source.profile.skills = [
      {
        name: "Fastify",
        key: "fastify",
        level: null,
        yearsOfExperience: null,
        evidence: "Built REST APIs with fastify for a payments service.",
      },
    ];
    const input = buildModelInput(source);
    const own = buildGroundingContext(input, source, findSkillKeys);
    expect(
      checkItem(
        item("Built REST APIs in Fastify for a payments service.", ["evidence:1"]),
        own,
        bullet,
      ),
    ).toEqual({ ok: true });
  });

  it("does not take generic technical terms for names, but still rejects acronym names", () => {
    // goodCv's summary: "APIs" is in no cited fact, and it is not a name.
    expect(checkItem(goodCv.summary, ctx, { threshold: 0.5 })).toEqual({ ok: true });
    expect(
      checkItem(
        item("Built REST APIs in TypeScript with JSON for a payments service.", [
          IDS.typescriptEvidence,
        ]),
        ctx,
        bullet,
      ),
    ).toEqual({ ok: true });
    for (const text of [
      "Built REST APIs in TypeScript for a payments service at IBM.",
      "Built REST APIs in TypeScript for a payments service while at MIT.",
    ]) {
      expect(checkItem(item(text, [IDS.typescriptEvidence]), ctx, bullet), text).toEqual({
        ok: false,
        reason: "unsupported_name",
      });
    }
  });

  it("rejects a language the cited facts do not write", () => {
    expect(checkItem(item("I work in English and Swedish.", ["language:1"]), ctx, opts)).toEqual({
      ok: false,
      reason: "unsupported_name",
    });
  });
});

describe("a supported claim family is not a blank cheque", () => {
  it("rejects a claim whose object the cited evidence does not contain", () => {
    const own = sourceWithEvidence("Led code reviews for the payments service.");
    const id = own.idOf("Led code reviews");
    for (const text of [
      "Led the company's engineering organisation.",
      "Led the migration to microservices.",
      "Led hiring for the platform department.",
    ]) {
      expect(checkItem(item(text, [id]), own.ctx, opts), text).toEqual({
        ok: false,
        reason: "unsupported_claim",
      });
    }
  });

  it("accepts the same claim about the same thing", () => {
    const own = sourceWithEvidence("Led code reviews for the payments service.");
    const id = own.idOf("Led code reviews");
    expect(checkItem(item("Led code reviews.", [id]), own.ctx, opts)).toEqual({ ok: true });
    expect(
      checkItem(item("Led code reviews for the payments service.", [id]), own.ctx, {
        threshold: 0.6,
      }),
    ).toEqual({ ok: true });
  });

  it("applies to other families too: a degree in one subject is not a degree in another", () => {
    const own = sourceWithEvidence("Holds a degree in physics.");
    const id = own.idOf("degree");
    expect(checkItem(item("Holds a degree in physics.", [id]), own.ctx, opts).ok).toBe(true);
    expect(checkItem(item("Holds a degree in computer science.", [id]), own.ctx, opts)).toEqual({
      ok: false,
      reason: "unsupported_claim",
    });
  });

  it("reads each claim in its own clause", () => {
    const own = sourceWithEvidence("Led code reviews, and mentored two interns.");
    const id = own.idOf("Led code");
    expect(checkItem(item("Led code reviews and mentored interns.", [id]), own.ctx, opts).ok).toBe(
      true,
    );
    expect(
      checkItem(item("Led code reviews and mentored junior developers.", [id]), own.ctx, opts),
    ).toEqual({ ok: false, reason: "unsupported_claim" });
  });
});

describe("denied or wished-for evidence supports nothing", () => {
  const cases: [string, string][] = [
    ["No leadership experience yet.", "Led a team of engineers."],
    ["I have never managed a team.", "Managed a team of engineers."],
    ["I do not have management experience.", "Managed engineers."],
    ["Haven't led a team before.", "Led a team of engineers."],
    ["Want to lead a team.", "Led a team of engineers."],
    ["Aspiring team lead.", "Led a team of engineers."],
    ["Aspiring engineering manager.", "Managed engineers."],
    ["Hoping to mentor junior developers.", "Mentored junior developers."],
    ["Looking to become a principal engineer.", "A principal engineer."],
    ["Eager to own the platform.", "Owned the platform."],
    ["No degree, learning on the job.", "Holds a degree."],
    ["Yet to be certified.", "Certified engineer."],
    ["Without any management responsibility.", "Responsible for management."],
  ];

  it.each(cases)("%s does not support %s", (fact, claim) => {
    const own = sourceWithEvidence(fact);
    const id = own.input.facts.find((f) => f.id.startsWith("evidence:"))!.id;
    expect(checkItem(item(claim, [id]), own.ctx, opts), claim).toEqual({
      ok: false,
      reason: "unsupported_claim",
    });
  });

  it("still counts an assertion that sits in another clause of the same fact", () => {
    const own = sourceWithEvidence(
      "No formal management title, but led a team of three engineers.",
    );
    const id = own.idOf("led a team");
    expect(checkItem(item("Led a team of three engineers.", [id]), own.ctx, opts)).toEqual({
      ok: true,
    });
    expect(checkItem(item("Held a formal management title.", [id]), own.ctx, opts).ok).toBe(false);
  });

  it("counts the same words when they are asserted", () => {
    const own = sourceWithEvidence("Led a team of three engineers.");
    const id = own.idOf("Led a team");
    expect(checkItem(item("Led a team of three engineers.", [id]), own.ctx, opts).ok).toBe(true);
  });
});

describe("vague durations", () => {
  const vague = [
    "Backend engineer with several years of experience.",
    "Backend engineer with many years in TypeScript.",
    "Backend engineer with multiple years of experience.",
    "Backend engineer with numerous years in TypeScript.",
    "Backend engineer with a few years of experience.",
    "Backend engineer who has used TypeScript for years.",
    "Backend engineer with years of experience in TypeScript.",
    "Over the years a backend engineer building TypeScript APIs.",
    "Backend engineer with more than a decade of experience.",
    "Backend engineer with over a decade in TypeScript.",
    "Backend engineer with decades of experience.",
  ];

  it.each(vague)("rejects %s", (text) => {
    expect(checkItem(item(text, ["headline", "years"]), ctx, opts), text).toMatchObject({
      ok: false,
    });
  });

  it("accepts a vague duration the cited fact itself states", () => {
    const own = sourceWithEvidence("Used TypeScript for many years.");
    const id = own.idOf("many years");
    expect(
      checkItem(item("Used TypeScript for many years.", [id]), own.ctx, { threshold: 0.6 }),
    ).toEqual({ ok: true });
  });

  it("does not take a numbered duration as licence for a vague or larger one", () => {
    expect(
      checkItem(item("Backend engineer with several years of experience.", ["years"]), ctx, opts)
        .ok,
    ).toBe(false);
    expect(
      checkItem(
        item("Backend engineer with more than 10 years of experience.", ["years"]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "years_mismatch" });
  });

  it("leaves numbered durations to the years check", () => {
    expect(
      checkItem(
        item("Backend engineer with 6 years of experience.", ["headline", "years"]),
        ctx,
        opts,
      ).ok,
    ).toBe(true);
  });
});

describe("years belong to the fact that states them", () => {
  it("does not let a skill's own years support a claim about total experience", () => {
    // skill:1 is "TypeScript, level: advanced, 5 years"; the total is 6 years (the `years` fact).
    expect(
      checkItem(
        item("Backend engineer with 5 years of professional experience.", [IDS.typescript]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "years_mismatch" });
    expect(
      checkItem(
        item("Five years of experience as a backend engineer.", ["headline", IDS.typescript]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "years_mismatch" });
  });

  it("accepts a skill's years when the claim names that skill", () => {
    for (const text of [
      "5 years of experience with TypeScript.",
      "Used TypeScript for 5 years.",
      "Five years working with TypeScript.",
    ]) {
      expect(checkItem(item(text, [IDS.typescript]), ctx, opts), text).toEqual({ ok: true });
    }
  });

  it("does not move a skill's years to another skill", () => {
    expect(
      checkItem(
        item("5 years of experience with PostgreSQL.", [IDS.typescript, IDS.postgres]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "years_mismatch" });
  });

  it("still accepts the total from the years fact, and years the candidate wrote themselves", () => {
    expect(checkItem(item("6 years of professional experience.", ["years"]), ctx, opts).ok).toBe(
      true,
    );
    const own = sourceWithEvidence("Maintained a billing system for 4 years.");
    expect(
      checkItem(item("Maintained a billing system for 4 years.", [own.idOf("billing")]), own.ctx, {
        threshold: 0.6,
      }),
    ).toEqual({ ok: true });
  });
});

describe("whole drafts with the closed gaps", () => {
  it("groundCv drops bullets that claim an unsupported object or a wished-for role", () => {
    const own = sourceWithEvidence(
      "Led code reviews for the payments service.",
      "Aspiring database team lead. Designed PostgreSQL schemas.",
    );
    const reviews = own.idOf("Led code reviews");
    const schemas = own.idOf("Designed PostgreSQL");
    const grounded = groundCv(
      {
        schemaVersion: 1,
        summary: { text: "Backend engineer.", cites: ["headline"] },
        bullets: [
          { text: "Led code reviews for the payments service.", cites: [reviews] },
          { text: "Led the company's engineering organisation.", cites: [reviews] },
          { text: "Ran the database team.", cites: [schemas] },
          { text: "Designed PostgreSQL schemas.", cites: [schemas] },
          { text: "Delivered the payments platform.", cites: [reviews] },
        ],
      },
      own.ctx,
      own.source,
    );
    expect(grounded?.content.bullets.map((b) => b.text)).toEqual([
      "Led code reviews for the payments service.",
      "Designed PostgreSQL schemas.",
    ]);
    expect(grounded?.dropped).toBe(3);
  });

  it("groundCv drops a summary that leans on a vague duration", () => {
    const grounded = groundCv(
      {
        ...goodCv,
        summary: { text: "Backend engineer with many years of experience.", cites: ["headline"] },
      },
      ctx,
      source,
    );
    expect(grounded?.ownSummary).toBe(true);
    expect(grounded?.content.summary.text).not.toMatch(/many years/);
  });

  it("groundCover drops paragraphs with unsupported claims and keeps the supported one", () => {
    const grounded = groundCover(
      {
        schemaVersion: 1,
        paragraphs: [
          goodCover.paragraphs[0],
          {
            text: "I successfully launched the payments platform and ran the team.",
            cites: [IDS.typescriptEvidence],
          },
          { text: "I have several years of leadership experience.", cites: ["headline"] },
        ],
      },
      ctx,
      "Acme Oy",
    );
    expect(grounded?.content.paragraphs).toHaveLength(1);
    expect(grounded?.dropped).toBe(2);
  });

  it("groundCover fails when nothing supported is left", () => {
    expect(
      groundCover(
        {
          schemaVersion: 1,
          paragraphs: [{ text: "I ran the team and delivered the platform.", cites: ["headline"] }],
        },
        ctx,
        "Acme Oy",
      ),
    ).toBeNull();
  });
});

describe("the job description is not evidence about the candidate", () => {
  function jobSource() {
    const job = makeSource();
    job.job.title = "Principal Backend Engineer";
    job.requirements.requiredSkills.push(
      { key: "distributed systems", name: "Distributed systems" },
      { key: "technical leadership", name: "Technical leadership" },
    );
    job.requirements.minYearsExperience = 12;
    return job;
  }
  const jobCtx = () => {
    const source = jobSource();
    return buildGroundingContext(buildModelInput(source), source, findSkillKeys);
  };

  it("rejects wording that only the requirements supply", () => {
    for (const text of [
      "I design distributed systems at scale.",
      "I bring technical leadership to backend teams.",
      "Strong background in distributed systems.",
    ]) {
      expect(checkItem(item(text, ["headline", IDS.typescript]), jobCtx(), opts).ok, text).toBe(
        false,
      );
    }
  });

  it("does not read the job's title as the candidate's seniority", () => {
    expect(checkItem(item("I am a principal engineer.", ["headline"]), jobCtx(), opts)).toEqual({
      ok: false,
      reason: "unsupported_claim",
    });
  });

  it("does not take the job's required years as the candidate's", () => {
    expect(
      checkItem(
        item("Backend engineer with 12 years of experience.", ["headline", "years"]),
        jobCtx(),
        opts,
      ),
    ).toEqual({ ok: false, reason: "years_mismatch" });
  });

  it("allows naming the role and the company exactly as the job does", () => {
    expect(
      checkItem(
        item("I am applying for the Principal Backend Engineer role at Acme Oy.", ["headline"]),
        jobCtx(),
        opts,
      ),
    ).toEqual({ ok: true });
  });

  it("allows a sentence about the role only when its wording is the candidate's own", () => {
    expect(
      checkItem(
        item("I am a backend engineer interested in the role at Acme Oy.", ["headline"]),
        jobCtx(),
        opts,
      ),
    ).toEqual({ ok: true });
  });
});

describe("naming the role", () => {
  function titled(title: string, headline: string) {
    const source = makeSource();
    source.job.title = title;
    source.profile.headline = headline;
    return buildGroundingContext(buildModelInput(source), source, findSkillKeys);
  }

  it("counts the candidate's own words even when they are also the job title", () => {
    const own = titled("Backend Engineer", "Backend engineer");
    expect(
      checkItem(
        item("Backend engineer with 6 years of experience building reliable APIs in TypeScript.", [
          "headline",
          "years",
          IDS.typescript,
        ]),
        own,
        { threshold: 0.5 },
      ).ok,
    ).toBe(true);
  });

  it("treats title words as neutral only inside the exact title, not when used loosely", () => {
    const own = titled("Distributed Systems Engineer", "Backend engineer");
    expect(checkItem(item("I design distributed systems.", ["headline"]), own, opts)).toEqual({
      ok: false,
      reason: "not_grounded",
    });
    expect(
      checkItem(
        item("I am applying for the Distributed Systems Engineer role at Acme Oy.", ["headline"]),
        own,
        opts,
      ),
    ).toEqual({ ok: true });
  });
});

describe("whole drafts with unsupported claims", () => {
  it("drops an unsupported bullet and keeps the supported ones", () => {
    const grounded = groundCv(
      {
        ...goodCv,
        bullets: [
          ...goodCv.bullets,
          { text: "Led a team of engineers.", cites: [IDS.typescriptEvidence] },
          { text: "Won an award for the payments service.", cites: [IDS.typescriptEvidence] },
        ],
      },
      ctx,
      source,
    );
    expect(grounded?.content.bullets.map((b) => b.text)).toEqual(goodCv.bullets.map((b) => b.text));
    expect(grounded?.dropped).toBe(2);
  });

  it("never keeps a summary that claims leadership the profile does not", () => {
    const grounded = groundCv(
      { ...goodCv, summary: { text: "Backend engineer who led a team.", cites: ["headline"] } },
      ctx,
      source,
    );
    expect(grounded?.ownSummary).toBe(true);
    expect(JSON.stringify(grounded)).not.toMatch(/led a team/i);
  });

  it("drops a cover letter paragraph that claims a degree or a team", () => {
    const grounded = groundCover(
      {
        schemaVersion: 1,
        paragraphs: [
          ...goodCover.paragraphs,
          { text: "I led a team and hold a Master's degree.", cites: ["headline", "years"] },
        ],
      },
      ctx,
      "Acme Oy",
    );
    expect(grounded?.content.paragraphs).toHaveLength(2);
    expect(grounded?.dropped).toBe(1);
  });
});

describe("sentence by sentence", () => {
  it("splits on sentence ends, not inside names such as Node.js", () => {
    expect(
      splitSentences("Built APIs in Node.js and TypeScript. I tuned queries! Done? Yes."),
    ).toEqual(["Built APIs in Node.js and TypeScript.", "I tuned queries!", "Done?", "Yes."]);
    expect(splitSentences("One sentence only")).toEqual(["One sentence only"]);
  });

  it("removes an invented sentence that grounded sentences around it used to carry", () => {
    const check = checkSentences(
      {
        text: "Built REST APIs in TypeScript for a payments service. I also used Docker to containerize applications across clusters.",
        cites: [IDS.typescriptEvidence],
      },
      ctx,
      { threshold: OVERLAP_THRESHOLDS.paragraph },
    );
    expect(check).toMatchObject({
      ok: true,
      text: "Built REST APIs in TypeScript for a payments service.",
    });
    expect(check.dropped).toHaveLength(1);
  });

  it("keeps the supported part of a paragraph and counts each removed sentence", () => {
    const grounded = groundCover(
      {
        schemaVersion: 1,
        paragraphs: [
          {
            text: "Built REST APIs in TypeScript for a payments service. I led a team of forty.",
            cites: [IDS.typescriptEvidence],
          },
        ],
      },
      ctx,
      source.job.company,
    );
    expect(grounded?.content.paragraphs.map((p) => p.text)).toEqual([
      "Built REST APIs in TypeScript for a payments service.",
    ]);
    expect(grounded?.dropped).toBe(1);
  });

  it("treats added praise and outcomes as claims the facts must state", () => {
    for (const text of [
      "Built robust and scalable REST APIs in TypeScript for a payments service.",
      "Built REST APIs in TypeScript for a payments service, enhancing its reliability.",
      "Built efficient REST APIs in TypeScript for a payments service.",
      "Built REST APIs in TypeScript with a strong background in payments.",
    ]) {
      expect(
        checkItem({ text, cites: [IDS.typescriptEvidence] }, ctx, { threshold: 0.4 }),
        text,
      ).toMatchObject({ ok: false, reason: "unsupported_claim" });
    }
  });
});

describe("sameItem and repeated bullets", () => {
  it("treats a contained or mostly shared wording as the same item", () => {
    expect(
      sameItem("Maintained internal tools in Java.", "Maintained internal tools in Java. MARKER"),
    ).toBe(true);
    expect(sameItem("Built REST APIs in TypeScript.", "built rest apis in typescript")).toBe(true);
    expect(sameItem("Built REST APIs in TypeScript.", "Designed PostgreSQL schemas.")).toBe(false);
  });

  it("drops a bullet that repeats another with a word added", () => {
    const grounded = groundCv(
      {
        ...goodCv,
        bullets: [
          goodCv.bullets[0],
          { ...goodCv.bullets[0], text: `${goodCv.bullets[0].text.replace(/\.$/, "")} daily.` },
        ],
      },
      ctx,
      source,
    );
    expect(grounded?.content.bullets).toHaveLength(1);
    expect(grounded?.itemsDropped).toBe(1);
  });
});

describe("invented citations", () => {
  it("judges a sentence on the real facts it cites and never stores the invented id", () => {
    const check = checkSentences(
      {
        text: "I am applying for the Senior Backend Engineer role at Acme Oy. I have 8 years of experience.",
        cites: ["headline", "years:8"],
      },
      ctx,
      { threshold: OVERLAP_THRESHOLDS.paragraph },
    );
    // The opening is kept; "8 years", backed only by the invented id, is removed.
    expect(check).toMatchObject({
      ok: true,
      text: "I am applying for the Senior Backend Engineer role at Acme Oy.",
      cites: ["headline"],
    });
    expect(check.dropped).toEqual(["years_mismatch"]);
  });

  it("rejects an item that cites no real fact at all", () => {
    expect(
      checkSentences({ text: "Built REST APIs.", cites: ["evidence:99"] }, ctx, { threshold: 0.6 }),
    ).toMatchObject({ ok: false, reason: "unknown_cite" });
  });
});

describe("withOwnParagraph", () => {
  const names = (c: typeof ctx) => (text: string) =>
    findSkillKeys(text).some((key) => c.candidateSkillKeys.has(key));
  const roleOnly = (company: string) =>
    groundCover(
      {
        schemaVersion: 1,
        paragraphs: [
          { text: `I am applying for the role at ${company}.`, cites: ["headline"] },
          { text: "I speak English.", cites: ["language:1"] },
        ],
      },
      ctx,
      company,
    )!;

  it("leaves a letter that already names the candidate's skills alone", () => {
    const grounded = groundCover(goodCover, ctx, "Acme Oy")!;
    expect(withOwnParagraph(grounded, ctx, names(ctx))).toBe(grounded);
  });

  it("adds the candidate's own evidence, word for word, as the second paragraph", () => {
    const result = withOwnParagraph(roleOnly("Acme Oy"), ctx, names(ctx));
    expect(result.ownParagraph).toBe(true);
    const [, own] = result.content.paragraphs;
    expect(own.cites).toEqual(expect.arrayContaining([IDS.typescriptEvidence, IDS.typescript]));
    expect(own.text).toContain(ctx.facts.get(IDS.typescriptEvidence)!.replace(/\.$/, ""));
    expect(checkItem(own, ctx, { threshold: OVERLAP_THRESHOLDS.paragraph }).ok).toBe(true);
  });

  it("writes nothing when no skill has evidence: skill names alone are not a paragraph", () => {
    const thin = DRAFT_CASES.find((c) => c.id === "p02-skills-without-evidence")!.source;
    const thinCtx = buildGroundingContext(buildModelInput(thin), thin, findSkillKeys);
    const letter = groundCover(
      {
        schemaVersion: 1,
        paragraphs: [{ text: "I am applying for the role.", cites: ["headline"] }],
      },
      thinCtx,
      thin.job.company,
    )!;
    expect(withOwnParagraph(letter, thinCtx, names(thinCtx))).toBe(letter);
  });
});

describe("mentionsCandidateSkill", () => {
  const titled = makeSource({ job: { title: "TypeScript Developer", company: "Acme Oy" } });
  const titledCtx = buildGroundingContext(buildModelInput(titled), titled, findSkillKeys);

  it("does not count a skill that is only in the job's title", () => {
    expect(
      mentionsCandidateSkill(
        "I am applying for the TypeScript Developer role at Acme Oy.",
        titledCtx,
      ),
    ).toBe(false);
  });

  it("counts a skill the text says the candidate has", () => {
    expect(mentionsCandidateSkill("I built REST APIs in TypeScript.", titledCtx)).toBe(true);
    expect(mentionsCandidateSkill("I built REST APIs in Go.", titledCtx)).toBe(false);
  });
});

describe("numbers with a thousands separator", () => {
  const withCount = (evidence: string) => {
    const s = makeSource();
    s.profile.skills[1] = { ...s.profile.skills[1], evidence };
    return buildGroundingContext(buildModelInput(s), s, findSkillKeys);
  };
  const run = (c: typeof ctx, text: string) =>
    checkItem(item(text, [IDS.typescriptEvidence]), c, opts);

  it("treats 40,000 and 40000 as the same number, either way round", () => {
    const plain = withCount("Wrote a nightly job in TypeScript that checks 40000 payments.");
    expect(run(plain, "Wrote a nightly job in TypeScript that checks 40,000 payments.")).toEqual({
      ok: true,
    });
    const separated = withCount("Wrote a nightly job in TypeScript that checks 40,000 payments.");
    expect(run(separated, "Wrote a nightly job in TypeScript that checks 40000 payments.")).toEqual(
      { ok: true },
    );
  });

  it("still rejects a different number, and does not read a decimal comma as a separator", () => {
    const plain = withCount("Wrote a nightly job in TypeScript that checks 40000 payments.");
    expect(run(plain, "Wrote a nightly job in TypeScript that checks 400,000 payments.")).toEqual({
      ok: false,
      reason: "unsupported_number",
    });
    const fifteen = withCount("Wrote a nightly job in TypeScript that checks 15 payments.");
    expect(run(fifteen, "Wrote a nightly job in TypeScript that checks 1,5 payments.")).toEqual({
      ok: false,
      reason: "unsupported_number",
    });
  });
});

describe("skill levels", () => {
  // makeSource: TypeScript advanced, PostgreSQL intermediate, Docker intermediate.
  const levels = [IDS.typescript, IDS.postgres];

  it("rejects a level above the one the candidate gave", () => {
    expect(
      checkItem(item("I have advanced skills in TypeScript and PostgreSQL.", levels), ctx, opts),
    ).toEqual({ ok: false, reason: "unsupported_claim" });
    expect(checkItem(item("I have advanced skills in Docker.", [IDS.docker]), ctx, opts)).toEqual({
      ok: false,
      reason: "unsupported_claim",
    });
  });

  it("accepts each skill at its own level, or lower", () => {
    expect(
      checkItem(
        item("I have advanced skills in TypeScript and intermediate skills in PostgreSQL.", levels),
        ctx,
        opts,
      ),
    ).toEqual({ ok: true });
    expect(
      checkItem(item("I have intermediate skills in TypeScript.", [IDS.typescript]), ctx, opts),
    ).toEqual({ ok: true });
  });

  it("applies a level to a list of skill names, not to a phrase that follows the list", () => {
    expect(
      checkItem(
        item("I have intermediate skills in PostgreSQL and Docker.", [IDS.postgres, IDS.docker]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: true });
    expect(
      checkItem(
        item("I have intermediate skills in PostgreSQL, and TypeScript and Docker.", [
          IDS.postgres,
          IDS.typescript,
          IDS.docker,
        ]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: true });
    // "advanced" reaches Docker through the list, and Docker is intermediate.
    expect(
      checkItem(
        item("I have advanced skills in TypeScript, and Docker.", [IDS.typescript, IDS.docker]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: false, reason: "unsupported_claim" });
    // A new phrase after the list is not part of it.
    expect(
      checkItem(
        item("I have advanced skills in TypeScript, working with PostgreSQL daily.", [
          IDS.typescript,
          IDS.postgres,
        ]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: true });
  });

  it("applies a level only up to the end of its clause", () => {
    expect(
      checkItem(
        item("I have advanced skills in TypeScript, and I designed PostgreSQL schemas.", [
          IDS.typescript,
          IDS.postgresEvidence,
        ]),
        ctx,
        opts,
      ),
    ).toEqual({ ok: true });
  });
});
