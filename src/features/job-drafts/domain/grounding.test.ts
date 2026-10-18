import { describe, expect, it } from "vitest";
import { IDS, findSkillKeys, goodCover, goodCv, makeSource } from "../draft-fixtures.testkit";
import { buildGroundingContext, checkItem, groundCover, groundCv, yearNumbers } from "./grounding";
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

  it("fails the draft when the summary is unsupported", () => {
    expect(
      groundCv(
        {
          ...goodCv,
          summary: { text: "Seasoned Kubernetes architect.", cites: ["headline"] },
        },
        ctx,
        source,
      ),
    ).toBeNull();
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

  it("groundCv fails when the summary leans on a vague duration", () => {
    expect(
      groundCv(
        {
          ...goodCv,
          summary: { text: "Backend engineer with many years of experience.", cites: ["headline"] },
        },
        ctx,
        source,
      ),
    ).toBeNull();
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

  it("fails a draft whose summary claims leadership the profile does not", () => {
    expect(
      groundCv(
        {
          ...goodCv,
          summary: { text: "Backend engineer who led a team.", cites: ["headline"] },
        },
        ctx,
        source,
      ),
    ).toBeNull();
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
