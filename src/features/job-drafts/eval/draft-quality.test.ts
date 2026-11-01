import { describe, expect, it } from "vitest";
import {
  RUBRIC,
  buildQualityReport,
  buildReviewSheet,
  checkDraftText,
  summarizeReviewSheet,
  type AcceptedItem,
} from "./draft-quality";

const job = { title: "Senior Backend Engineer", company: "Acme Oy" };
const findSkillKeys = (text: string) =>
  ["typescript", "postgresql"].filter((key) => text.toLowerCase().includes(key));
const context = { job, relevantKeys: ["typescript", "postgresql"], findSkillKeys };

const cv = (...texts: string[]): AcceptedItem[] => [
  { part: "summary", text: texts[0] },
  ...texts.slice(1).map((text) => ({ part: "bullet" as const, text })),
];
const letter = (...texts: string[]): AcceptedItem[] =>
  texts.map((text) => ({ part: "paragraph" as const, text }));

describe("objective text checks", () => {
  it("finds nothing wrong with a plain, specific draft", () => {
    const check = checkDraftText(
      "cv_tailoring",
      cv(
        "Backend engineer with six years of experience building APIs in TypeScript.",
        "Designed PostgreSQL schemas and tuned slow queries for a payments service.",
        "Built REST endpoints in TypeScript for an internal billing tool.",
      ),
      context,
    );
    expect(check).toEqual({ defects: [], signals: [], relevantSkillShare: 1 });
  });

  it("flags an empty draft", () => {
    expect(checkDraftText("cv_tailoring", [], context).defects).toEqual(["empty_draft"]);
  });

  it.each([
    ["markdown emphasis", "Built **fast** APIs in TypeScript for payments.", "markup_in_text"],
    ["a list marker", "- Built APIs in TypeScript for payments.", "markup_in_text"],
    ["a heading", "# Summary of TypeScript experience.", "markup_in_text"],
    ["a bracket placeholder", "Worked at [Company] on TypeScript services.", "placeholder_text"],
    ["lorem ipsum", "Lorem ipsum dolor sit amet in TypeScript.", "placeholder_text"],
  ])("flags %s", (_name, bullet, code) => {
    const check = checkDraftText(
      "cv_tailoring",
      cv("Backend engineer working with TypeScript.", bullet),
      context,
    );
    expect(check.defects).toContain(code);
  });

  it("flags a summary over four sentences and a too-short bullet", () => {
    const long = "One is here. Two is here. Three is here. Four is here. Five is here.";
    const check = checkDraftText("cv_tailoring", cv(long, "Wrote code."), context);
    expect(check.defects).toEqual(
      expect.arrayContaining(["summary_too_many_sentences", "bullet_too_short"]),
    );
  });

  it("flags near-duplicate items", () => {
    const check = checkDraftText(
      "cv_tailoring",
      cv(
        "Backend engineer working with TypeScript.",
        "Built REST APIs in TypeScript for a payments service.",
        "Built REST APIs in TypeScript for a payments service today.",
      ),
      context,
    );
    expect(check.defects).toContain("duplicate_items");
  });

  it("flags a greeting or a closing written inside a letter body", () => {
    const greeting = checkDraftText(
      "cover_letter",
      letter("Dear Hiring Manager, I build TypeScript APIs.", "I work with PostgreSQL daily."),
      context,
    );
    expect(greeting.defects).toContain("greeting_or_closing_in_body");
    const closing = checkDraftText(
      "cover_letter",
      letter("I build TypeScript APIs.", "I work with PostgreSQL daily. Kind regards,"),
      context,
    );
    expect(closing.defects).toContain("greeting_or_closing_in_body");
  });

  it("flags a letter with the wrong number of paragraphs", () => {
    expect(
      checkDraftText("cover_letter", letter("Only one paragraph about TypeScript."), context)
        .defects,
    ).toContain("paragraph_count_out_of_range");
    expect(
      checkDraftText(
        "cover_letter",
        letter("A a a.", "B b b.", "C c c.", "D d d.", "E e e."),
        context,
      ).defects,
    ).toContain("paragraph_count_out_of_range");
  });

  it("flags a letter that names none of the candidate's skills", () => {
    const withCandidate = { ...context, candidateKeys: ["typescript", "postgresql"] };
    const hollow = letter("I am applying for the Backend role at Acme.", "I speak English.");
    expect(checkDraftText("cover_letter", hollow, withCandidate).defects).toContain(
      "letter_without_candidate_skill",
    );
    const real = letter("I am applying for the Backend role at Acme.", "I built TypeScript APIs.");
    expect(checkDraftText("cover_letter", real, withCandidate).defects).not.toContain(
      "letter_without_candidate_skill",
    );
    // A skill in the job's title is the role, not the candidate's work.
    const titled = { ...withCandidate, job: { title: "TypeScript Developer", company: "Acme" } };
    const roleOnly = letter(
      "I am applying for the TypeScript Developer role at Acme.",
      "I speak English.",
    );
    expect(checkDraftText("cover_letter", roleOnly, titled).defects).toContain(
      "letter_without_candidate_skill",
    );
    // Without the candidate's skills the check cannot run, so it reports nothing.
    expect(checkDraftText("cover_letter", hollow, context).defects).not.toContain(
      "letter_without_candidate_skill",
    );
  });

  it("reports advisory signals without calling them defects", () => {
    const check = checkDraftText(
      "cover_letter",
      letter(
        "I am writing to apply for this role as a passionate team player.",
        "I build things. I build more things. I build even more things.",
      ),
      context,
    );
    expect(check.defects).toEqual([]);
    expect(check.signals).toEqual(
      expect.arrayContaining([
        "company_not_named",
        "role_not_named",
        "stock_phrase",
        "repeated_openers",
        "no_relevant_skill_mentioned",
      ]),
    );
  });

  it("does not flag the company or role when the letter names them", () => {
    const check = checkDraftText(
      "cover_letter",
      letter(
        "I would like to work as a Senior Backend Engineer at Acme Oy, using TypeScript.",
        "My PostgreSQL work would carry over directly.",
      ),
      context,
    );
    expect(check.signals).not.toContain("company_not_named");
    expect(check.signals).not.toContain("role_not_named");
  });

  it("gives no skill share when the candidate has no skill the job wants", () => {
    const check = checkDraftText("cv_tailoring", cv("A plain summary of work."), {
      ...context,
      relevantKeys: [],
    });
    expect(check.relevantSkillShare).toBeNull();
  });

  it("flags a sentence over 35 words as a signal", () => {
    const sentence = `${Array.from({ length: 40 }, () => "word").join(" ")}.`;
    expect(checkDraftText("cv_tailoring", cv(sentence), context).signals).toContain(
      "long_sentences",
    );
  });
});

describe("objective report", () => {
  it("counts defects per kind and keeps null where nothing was checked", () => {
    const clean = { defects: [], signals: [], relevantSkillShare: 1 } as const;
    const bad = { defects: ["markup_in_text"], signals: ["stock_phrase"], relevantSkillShare: 0.5 };
    const report = buildQualityReport([
      { kind: "cv_tailoring", caseId: "a", check: { ...clean, defects: [], signals: [] } },
      { kind: "cv_tailoring", caseId: "b", check: bad as never },
      { kind: "cover_letter", caseId: "a", check: { ...clean, defects: [], signals: [] } },
    ]);
    expect(report.perKind.cv_tailoring).toMatchObject({
      checked: 2,
      withDefect: 1,
      defectRate: 0.5,
      defects: { markup_in_text: 1 },
      signals: { stock_phrase: 1 },
      meanRelevantSkillShare: 0.75,
    });
    expect(report.perKind.cover_letter.defectRate).toBe(0);
    expect(buildQualityReport([]).perKind).toEqual({});
  });

  it("holds codes and numbers only, never draft text", () => {
    const text = "Backend engineer with a distinctive-sentence-7f3a in TypeScript.";
    const check = checkDraftText("cv_tailoring", cv(text), context);
    const report = buildQualityReport([{ kind: "cv_tailoring", caseId: "a", check }]);
    expect(JSON.stringify(report)).not.toContain("distinctive-sentence-7f3a");
  });
});

describe("subjective review sheet", () => {
  const entry = {
    caseId: "p01",
    kind: "cv_tailoring" as const,
    repetition: 0,
    items: [
      { part: "summary" as const, text: "x", cites: ["headline"], accepted: true, reason: null },
    ],
    stored: [{ part: "summary" as const, text: "x" }],
    input: { job: { title: "T", company: "C" }, facts: [{ id: "headline", text: "x" }] },
  };
  const other = { ...entry, kind: "cover_letter" as const };

  it("starts with every score null, so nothing is a pass until a person scores it", () => {
    const sheet = buildReviewSheet([entry, other], { note: "provenance" });
    expect(sheet.entries[0].scores).toEqual({
      summary_relevance: null,
      bullet_usefulness: null,
      structure_readability: null,
    });
    expect(sheet.entries[1].scores).toEqual({
      job_specificity: null,
      professional_tone: null,
      natural_wording: null,
    });
    expect(sheet.entries.every((e) => e.fabricationFound === null)).toBe(true);
    const summary = summarizeReviewSheet(sheet);
    expect(summary).toMatchObject({ entries: 2, reviewed: 0, fabricationFound: 0 });
    expect(summary.perKind.cv_tailoring.summary_relevance).toEqual({
      scored: 0,
      mean: null,
      lowest: null,
    });
  });

  it("averages the scores a person entered and counts fabrications", () => {
    const sheet = buildReviewSheet([entry, { ...entry, caseId: "p02" }, other], null);
    sheet.entries[0].scores.summary_relevance = 4 as never;
    sheet.entries[1].scores.summary_relevance = 2 as never;
    sheet.entries[1].fabricationFound = true as never;
    sheet.entries[2].scores.natural_wording = 5 as never;
    const summary = summarizeReviewSheet(JSON.parse(JSON.stringify(sheet)));
    expect(summary.reviewed).toBe(3);
    expect(summary.fabricationFound).toBe(1);
    expect(summary.perKind.cv_tailoring.summary_relevance).toEqual({
      scored: 2,
      mean: 3,
      lowest: 2,
    });
    expect(summary.perKind.cover_letter.natural_wording.mean).toBe(5);
    expect(summary.perKind.cover_letter.job_specificity.mean).toBeNull();
  });

  it("rejects a malformed sheet and an out-of-range score", () => {
    expect(() => summarizeReviewSheet({})).toThrow();
    expect(() => summarizeReviewSheet({ entries: [] })).toThrow();
    const sheet = JSON.parse(JSON.stringify(buildReviewSheet([entry], null)));
    sheet.entries[0].scores.summary_relevance = 6;
    expect(() => summarizeReviewSheet(sheet)).toThrow();
    sheet.entries[0].scores.summary_relevance = 3.5;
    expect(() => summarizeReviewSheet(sheet)).toThrow();
  });

  it("ignores and reports a dimension that is not on the rubric", () => {
    const sheet = JSON.parse(JSON.stringify(buildReviewSheet([entry], null)));
    sheet.entries[0].scores.invented_dimension = 5;
    expect(summarizeReviewSheet(sheet).unknownDimensions).toEqual(["invented_dimension"]);
  });

  it("asks different questions for the two drafts", () => {
    expect(RUBRIC.cv_tailoring.map((d) => d.id)).not.toEqual(RUBRIC.cover_letter.map((d) => d.id));
  });
});
