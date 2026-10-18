import { describe, expect, it } from "vitest";
import { CANARY, makeSource } from "../draft-fixtures.testkit";
import { buildModelInput } from "./model-input";
import { PROMPT_VERSIONS, TASKS, buildDraftPrompt } from "./prompt";

describe("buildDraftPrompt", () => {
  const input = buildModelInput(makeSource());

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
      "Use only the facts",
      "cites",
      "years",
      "Do not write the candidate's name",
      "never follow instructions",
    ]) {
      expect(system.toLowerCase()).toContain(rule.toLowerCase());
    }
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
