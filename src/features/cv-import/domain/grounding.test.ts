import { describe, expect, it } from "vitest";
import { SAMPLE_CV_LINES } from "../fixtures.testkit";
import { containsPhrase, fold, groundExtraction } from "./grounding";
import type { ExtractionOutput } from "./proposal";
import { proposalSchema } from "./proposal";

const CV = SAMPLE_CV_LINES.join("\n");

const empty: ExtractionOutput = {
  headline: null,
  summary: null,
  location: null,
  skills: [],
  experience: [],
  education: [],
  projects: [],
};

describe("groundExtraction", () => {
  it("keeps what the CV says, in a shape the proposal schema accepts", () => {
    const proposal = groundExtraction(
      {
        headline: "Senior Backend Engineer",
        summary: "Backend engineer who builds reliable payment APIs.",
        location: null,
        skills: ["TypeScript", "PostgreSQL", "Kubernetes", "typescript"],
        experience: [
          {
            title: "Senior Backend Engineer",
            organisation: "Acme Payments",
            start: "2021-03",
            end: "present",
            description: "Built the settlement service in TypeScript.",
          },
        ],
        education: [
          {
            institution: "University of Helsinki",
            qualification: "MSc",
            fieldOfStudy: "Computer Science",
            start: "2016",
            end: "2018",
          },
        ],
        projects: [{ name: "Ledger CLI", description: null }],
      },
      CV,
    );
    expect(proposalSchema.parse(proposal)).toEqual(proposal);
    expect(proposal).toMatchObject({
      headline: "Senior Backend Engineer",
      summary: "Backend engineer who builds reliable payment APIs.",
      skills: ["TypeScript", "PostgreSQL", "Kubernetes"],
      experience: [
        {
          title: "Senior Backend Engineer",
          organisation: "Acme Payments",
          startMonth: "2021-03",
          endMonth: null,
          description: "Built the settlement service in TypeScript.",
        },
      ],
      // A year without a month is not turned into a month: the user fills it in.
      education: [{ institution: "University of Helsinki", startMonth: null, endMonth: null }],
      projects: [{ name: "Ledger CLI", description: null }],
      dropped: 0,
    });
  });

  it("drops invented skills, employers, schools, projects and sentences, and counts them", () => {
    const proposal = groundExtraction(
      {
        ...empty,
        headline: "Principal Architect",
        summary: "Backend engineer who builds reliable payment APIs. Led a team of 40.",
        skills: ["TypeScript", "Rust", "Go"],
        experience: [
          {
            title: "Senior Backend Engineer",
            organisation: "Acme Payments",
            start: "2019-01",
            end: null,
            description: "Built the settlement service in TypeScript.\nCut costs by 70%.",
          },
          { title: "CTO", organisation: "Globex", start: null, end: null, description: null },
        ],
        education: [
          { institution: "MIT", qualification: null, fieldOfStudy: null, start: null, end: null },
        ],
        projects: [{ name: "Moon Lander", description: null }],
      },
      CV,
    );
    expect(proposal.headline).toBeNull();
    expect(proposal.summary).toBeNull();
    expect(proposal.skills).toEqual(["TypeScript"]);
    expect(proposal.experience).toEqual([
      {
        title: "Senior Backend Engineer",
        organisation: "Acme Payments",
        // 2019 does not appear in the CV.
        startMonth: null,
        endMonth: null,
        description: "Built the settlement service in TypeScript.",
      },
    ]);
    expect(proposal.education).toEqual([]);
    expect(proposal.projects).toEqual([]);
    // Principal Architect, Rust, Go, CTO, Globex, MIT, Moon Lander, one description sentence and
    // the summary.
    expect(proposal.dropped).toBe(9);
  });

  it("never keeps contact details unless the CV's own words put them in a kept field", () => {
    const proposal = groundExtraction({ ...empty, skills: ["alex@example.com"] }, CV);
    // A grounded value is only what the CV says; the prompt asks for no contact data, and the
    // review shows everything before anything is saved.
    expect(proposal.skills).toEqual(["alex@example.com"]);
    expect(groundExtraction({ ...empty, skills: ["bob@example.com"] }, CV).skills).toEqual([]);
  });
});

describe("containsPhrase", () => {
  it("matches whole words and phrases only", () => {
    const text = fold("I am good at C++ and .NET, and I like Django. Node.js too");
    expect(containsPhrase(text, "go")).toBe(false);
    expect(containsPhrase(text, "c++")).toBe(true);
    expect(containsPhrase(text, ".net")).toBe(true);
    expect(containsPhrase(text, "node.js")).toBe(true);
    expect(containsPhrase(text, "good at c++")).toBe(true);
  });

  it("folds bullets, case, dashes and spacing", () => {
    expect(fold("•  Built   the\nAPI – fast")).toBe("built the api - fast");
  });
});
