import { describe, expect, it } from "vitest";
import { explainRequirements } from "./explanation";
import type { GroundedRequirements } from "./requirements";

const skill = (name: string) => ({ key: name.toLowerCase(), name, mapped: true, quote: name });

const base: GroundedRequirements = {
  schemaVersion: 2,
  dictionaryVersion: "skills-v1",
  requiredSkills: [],
  preferredSkills: [],
  minYearsExperience: null,
  languages: [],
  workMode: null,
  locations: [],
  droppedUngrounded: 0,
  education: [],
  experience: [],
  responsibilities: [],
  keywords: [],
};

describe("explainRequirements", () => {
  it("restates each computed fact as one plain sentence", () => {
    expect(
      explainRequirements({
        ...base,
        requiredSkills: [skill("Python"), skill("SQL"), skill("AWS")],
        preferredSkills: [skill("Docker")],
        minYearsExperience: 1,
        education: [{ quote: "A degree", required: true }],
        experience: [
          { quote: "Payments", required: false },
          { quote: "Leading", required: true },
        ],
        responsibilities: [{ quote: "Build" }, { quote: "Run" }],
        languages: [
          { language: "English", required: true },
          { language: "Finnish", required: false },
        ],
        workMode: "hybrid",
        locations: ["Helsinki"],
        keywords: [
          { key: "python", name: "Python", count: 4 },
          { key: "sql", name: "SQL", count: 2 },
          { key: "aws", name: "AWS", count: 1 },
        ],
      }),
    ).toEqual([
      "The posting requires Python, SQL and AWS.",
      "It would also like Docker, but does not require it.",
      "It asks for at least 1 year of experience.",
      "It names 1 education requirement and 2 other experience requirements, 1 of them marked as preferred.",
      "It lists 2 responsibilities.",
      "English is required.",
      "Finnish is a plus.",
      "The work is hybrid, in Helsinki.",
      "The skills it mentions most often are Python (4 times) and SQL (2 times).",
    ]);
  });

  it("says so when nothing was found, and reads a version 1 result", () => {
    expect(explainRequirements(base)).toEqual([
      "The analysis found no specific requirements in this posting.",
    ]);
    const v1: GroundedRequirements = { ...base, schemaVersion: 1 };
    delete v1.education;
    delete v1.experience;
    delete v1.responsibilities;
    delete v1.keywords;
    expect(explainRequirements({ ...v1, preferredSkills: [skill("Go"), skill("Rust")] })).toEqual([
      "It would like Go and Rust, but does not require them.",
    ]);
  });
});
