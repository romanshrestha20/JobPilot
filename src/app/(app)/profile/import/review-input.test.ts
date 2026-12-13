import { describe, expect, it } from "vitest";
import type { Proposal } from "@/features/cv-import";
import { countAccepted, readAcceptedItems } from "./review-input";

const proposal: Proposal = {
  schemaVersion: 1,
  headline: "Backend Engineer",
  summary: null,
  location: null,
  skills: ["TypeScript", "PostgreSQL"],
  experience: [
    {
      title: "Engineer",
      organisation: "Acme",
      startMonth: "2021-03",
      endMonth: null,
      description: null,
    },
  ],
  education: [],
  projects: [],
  dropped: 0,
};

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

describe("readAcceptedItems", () => {
  it("reads only ticked items, with the user's edits", () => {
    const items = readAcceptedItems(
      form({
        "headline.accept": "on",
        "headline.value": "Senior Backend Engineer",
        "skill.0.name": "TypeScript",
        "skill.1.accept": "on",
        "skill.1.name": "Postgres",
        "exp.0.accept": "on",
        "exp.0.title": "Engineer",
        "exp.0.organisation": "Acme",
        "exp.0.startMonth": "2021-03",
      }),
      proposal,
    );
    expect(items.profile).toEqual({ headline: "Senior Backend Engineer" });
    expect(items.skills.map((s) => s.name)).toEqual(["Postgres"]);
    expect(items.experience).toEqual([
      {
        kind: "job",
        title: "Engineer",
        organisation: "Acme",
        startMonth: "2021-03",
        endMonth: "",
        description: "",
        skillIds: "",
      },
    ]);
    expect(countAccepted(items)).toBe(3);
  });

  it("ignores positions and fields that were never suggested", () => {
    const items = readAcceptedItems(
      form({
        "skill.7.accept": "on",
        "skill.7.name": "Injected",
        "summary.accept": "on",
        "summary.value": "Not suggested",
        "edu.0.accept": "on",
        "edu.0.institution": "Injected U",
        userId: "someone-else",
      }),
      proposal,
    );
    expect(countAccepted(items)).toBe(0);
  });
});
