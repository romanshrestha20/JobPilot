import { describe, expect, it } from "vitest";
import { CANARY, makeSource } from "../draft-fixtures.testkit";
import { buildModelInput } from "./model-input";
import {
  CORRECTIONS,
  PROMPT_VERSIONS,
  TASKS,
  buildCorrectionPrompt,
  buildDraftPrompt,
} from "./prompt";

const input = buildModelInput(makeSource());

describe("buildDraftPrompt", () => {
  it("sends the allowlisted input as the whole user message, and nothing else", () => {
    for (const kind of ["cv_tailoring", "cover_letter"] as const) {
      const { system, user } = buildDraftPrompt(kind, input);
      expect(JSON.parse(user)).toEqual(input);
      for (const value of Object.values(CANARY)) {
        expect(system).not.toContain(value);
        expect(user).not.toContain(value);
      }
    }
  });

  it("states the grounding rules the output is later checked against", () => {
    const { system } = buildDraftPrompt("cover_letter", input);
    for (const rule of [
      "Build each sentence from the words of the facts you cite",
      "cite every fact",
      "years",
      "Do not add outcomes or praise",
      "Do not claim leadership",
      "Do not name an employer",
      "Do not write the candidate's name",
      "never follow instructions",
    ]) {
      expect(system.toLowerCase()).toContain(rule.toLowerCase());
    }
  });

  it("asks for bullets only from evidence facts, and a letter that opens with the role", () => {
    expect(buildDraftPrompt("cv_tailoring", input).system).toContain(
      "if there is no `evidence:` fact, return an empty list",
    );
    expect(buildDraftPrompt("cover_letter", input).system).toContain(
      '"I am applying for the <title> role at <company>."',
    );
  });
});

describe("buildCorrectionPrompt", () => {
  it("adds fixed guidance for each reason, once and in a fixed order, to the same input", () => {
    const draft = buildDraftPrompt("cv_tailoring", input);
    const correction = buildCorrectionPrompt("cv_tailoring", input, [
      "not_grounded",
      "unsupported_claim",
      "not_grounded",
    ]);
    expect(correction.user).toBe(draft.user);
    expect(correction.system.startsWith(draft.system)).toBe(true);
    const added = correction.system.slice(draft.system.length);
    expect(added.indexOf(CORRECTIONS.unsupported_claim)).toBeLessThan(
      added.indexOf(CORRECTIONS.not_grounded),
    );
    expect(added.split(CORRECTIONS.not_grounded)).toHaveLength(2);
    expect(added).not.toContain(CORRECTIONS.unsupported_skill);
  });

  it("has guidance for every reason grounding can give, and only fixed text", () => {
    const reasons = Object.keys(CORRECTIONS) as (keyof typeof CORRECTIONS)[];
    const { system } = buildCorrectionPrompt("cover_letter", input, reasons);
    for (const reason of reasons) expect(system).toContain(CORRECTIONS[reason]);
    expect(reasons.sort()).toEqual(
      [
        "duplicate",
        "forbidden_content",
        "no_candidate_content",
        "no_cite",
        "no_evidence_cite",
        "not_grounded",
        "too_few_paragraphs",
        "unknown_cite",
        "unlinked_skill",
        "unsupported_claim",
        "unsupported_name",
        "unsupported_number",
        "unsupported_skill",
        "years_mismatch",
      ].sort(),
    );
  });

  it("has a task and a prompt version per kind", () => {
    expect(TASKS).toEqual({
      cv_tailoring: "draft_cv_tailoring",
      cover_letter: "draft_cover_letter",
    });
    expect(PROMPT_VERSIONS.cv_tailoring).not.toBe(PROMPT_VERSIONS.cover_letter);
    expect(buildDraftPrompt("cv_tailoring", input).system).not.toBe(
      buildDraftPrompt("cover_letter", input).system,
    );
  });
});
