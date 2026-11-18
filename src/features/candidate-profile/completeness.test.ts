import { describe, expect, it } from "vitest";
import { profileCompleteness } from "./completeness";

const now = new Date();
const empty = { profile: null, skills: [], experience: [], projects: [], education: [] };
const fullProfile = {
  headline: "Developer",
  summary: "Builds things.",
  location: null,
  yearsOfExperience: null,
  languages: ["English"],
  workModes: ["remote" as const],
  updatedAt: now,
};
const skill = {
  id: "s",
  name: "Go",
  level: null,
  yearsOfExperience: null,
  evidence: null,
  updatedAt: now,
};
const project = {
  id: "p",
  name: "App",
  contribution: null,
  description: null,
  url: null,
  startMonth: null,
  endMonth: null,
  skills: [],
  updatedAt: now,
};

const doneKeys = (input: Parameters<typeof profileCompleteness>[0]) =>
  profileCompleteness(input)
    .items.filter((item) => item.done)
    .map((item) => item.key);

describe("profileCompleteness", () => {
  it("lists seven items and none is done for a new user", () => {
    const result = profileCompleteness(empty);
    expect(result).toMatchObject({ done: 0, total: 7 });
    expect(result.items.map((item) => item.section)).toEqual([
      "about",
      "about",
      "experience",
      "skills",
      "experience",
      "about",
      "about",
    ]);
  });

  it("counts the about-you fields", () => {
    expect(doneKeys({ ...empty, profile: fullProfile })).toEqual([
      "headline",
      "summary",
      "languages",
      "workModes",
    ]);
  });

  it("counts a project as experience, but not as described until it has text", () => {
    expect(doneKeys({ ...empty, projects: [project] })).toEqual(["experience"]);
    expect(doneKeys({ ...empty, projects: [{ ...project, contribution: "Wrote it" }] })).toEqual([
      "experience",
      "described",
    ]);
  });

  it("counts skill evidence as a description", () => {
    expect(doneKeys({ ...empty, skills: [{ ...skill, evidence: "Shipped a CLI" }] })).toEqual([
      "skills",
      "described",
    ]);
  });

  it("is complete when everything is filled in", () => {
    const result = profileCompleteness({
      ...empty,
      profile: fullProfile,
      skills: [skill],
      projects: [{ ...project, description: "An app" }],
    });
    expect(result).toMatchObject({ done: 7, total: 7 });
  });
});
