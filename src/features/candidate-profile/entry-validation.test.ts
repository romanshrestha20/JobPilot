import { describe, expect, it } from "vitest";
import { EDUCATION_FIELDS } from "./education/form";
import { educationInputSchema } from "./education/validation";
import { readEntryForm } from "./entry-form";
import { EXPERIENCE_FIELDS } from "./experience/form";
import { experienceInputSchema } from "./experience/validation";
import { PROJECT_FIELDS } from "./projects/form";
import { projectInputSchema } from "./projects/validation";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.append(key, value);
  return data;
}

const experience = {
  kind: "internship",
  title: "Developer intern",
  organisation: "Acme",
  startMonth: "2024-05",
  endMonth: "",
  description: "",
};
const education = {
  institution: "University of Helsinki",
  qualification: "",
  fieldOfStudy: "",
  startMonth: "",
  endMonth: "",
  description: "",
};
const project = {
  name: "Route planner",
  contribution: "",
  description: "",
  url: "",
  startMonth: "",
  endMonth: "",
};

const issuePaths = (result: { error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join(".")) ?? [];

describe("form reading", () => {
  it("reads only the named fields, so forged ids and owners never reach the service", () => {
    const values = readEntryForm(
      form({ ...experience, id: "x", userId: "someone-else", extra: "1" }),
      EXPERIENCE_FIELDS,
    );
    expect(Object.keys(values).sort()).toEqual([...EXPERIENCE_FIELDS].sort());
    expect(experienceInputSchema.safeParse(values).success).toBe(true);
  });

  it("turns a missing field into an empty string", () => {
    expect(readEntryForm(form({}), PROJECT_FIELDS).name).toBe("");
  });
});

describe("experience", () => {
  it("accepts the form's strings and normalises empty optional fields", () => {
    expect(experienceInputSchema.parse(experience)).toEqual({
      ...experience,
      endMonth: null,
      description: null,
    });
  });

  it("rejects unknown keys, a missing start and an unknown kind", () => {
    expect(experienceInputSchema.safeParse({ ...experience, userId: "x" }).success).toBe(false);
    expect(issuePaths(experienceInputSchema.safeParse({ ...experience, startMonth: "" }))).toEqual([
      "startMonth",
    ]);
    expect(issuePaths(experienceInputSchema.safeParse({ ...experience, kind: "" }))).toEqual([
      "kind",
    ]);
  });

  it("puts an end before the start on the end month", () => {
    const result = experienceInputSchema.safeParse({ ...experience, endMonth: "2024-04" });
    expect(issuePaths(result)).toEqual(["endMonth"]);
    expect(experienceInputSchema.safeParse({ ...experience, endMonth: "2024-05" }).success).toBe(
      true,
    );
  });

  it("enforces the limits", () => {
    expect(experienceInputSchema.safeParse({ ...experience, title: "a".repeat(121) }).success).toBe(
      false,
    );
    expect(
      experienceInputSchema.safeParse({ ...experience, description: "a".repeat(1001) }).success,
    ).toBe(false);
  });
});

describe("education", () => {
  it("needs only the institution", () => {
    expect(educationInputSchema.parse(education)).toMatchObject({
      institution: "University of Helsinki",
      qualification: null,
      startMonth: null,
    });
    expect(issuePaths(educationInputSchema.safeParse({ ...education, institution: " " }))).toEqual([
      "institution",
    ]);
  });

  it("checks the month order only when both months are given", () => {
    expect(
      educationInputSchema.safeParse({ ...education, startMonth: "2020-09", endMonth: "2019-06" })
        .success,
    ).toBe(false);
    expect(educationInputSchema.safeParse({ ...education, endMonth: "2019-06" }).success).toBe(
      true,
    );
  });

  it("keeps the qualification on one line", () => {
    expect(
      educationInputSchema.safeParse({ ...education, qualification: "BSc\nMSc" }).success,
    ).toBe(false);
  });

  it("keeps the form's field list in step with the schema", () => {
    expect(Object.keys(educationInputSchema.parse(education)).sort()).toEqual(
      [...EDUCATION_FIELDS].sort(),
    );
  });
});

describe("projects", () => {
  it("accepts an http(s) link", () => {
    for (const url of ["https://github.com/me/route-planner", "http://example.com/a?b=c"]) {
      expect(projectInputSchema.parse({ ...project, url }).url).toBe(url);
    }
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,hi",
    "ftp://example.com",
    "github.com/me/project",
    "HTTPS://example.com",
    "https://exa mple.com",
    "https://",
    `https://example.com/${"a".repeat(2048)}`,
  ])("rejects the link %s", (url) => {
    expect(issuePaths(projectInputSchema.safeParse({ ...project, url }))).toEqual(["url"]);
  });

  it("keeps contribution and description apart", () => {
    expect(
      projectInputSchema.parse({
        ...project,
        contribution: "Wrote the API",
        description: "An app",
      }),
    ).toMatchObject({ contribution: "Wrote the API", description: "An app" });
  });

  it("keeps the form's field list in step with the schema", () => {
    expect(Object.keys(projectInputSchema.parse(project)).sort()).toEqual(
      [...PROJECT_FIELDS].sort(),
    );
    expect(Object.keys(experienceInputSchema.parse(experience)).sort()).toEqual(
      [...EXPERIENCE_FIELDS].sort(),
    );
  });
});
