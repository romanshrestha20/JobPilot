import { describe, expect, it } from "vitest";
import { createArbeitnowProvider } from "./arbeitnow";

describe("Arbeitnow provider", () => {
  it("normalizes listings and filters Finnish remote results", async () => {
    const provider = createArbeitnowProvider({
      getJson: async () => ({
        data: [
          {
            slug: "finland-engineer",
            title: "Senior Engineer",
            company_name: "Example Oy",
            description: "<p>Build APIs</p>",
            location: "Helsinki, Finland",
            remote: true,
            tags: ["TypeScript", " Finland "],
            url: "https://www.arbeitnow.com/view/finland-engineer",
            created_at: 1_735_689_600,
          },
          {
            slug: "berlin-designer",
            title: "Designer",
            company_name: "Other GmbH",
            description: "<p>Design systems</p>",
            location: "Berlin, Germany",
            remote: false,
            tags: [],
            url: "https://www.arbeitnow.com/view/berlin-designer",
            created_at: null,
          },
        ],
      }),
    });
    const result = await provider.search({ location: "Finland", remote: true });
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      providerId: "finland-engineer",
      company: "Example Oy",
      description: "Build APIs",
      tags: ["TypeScript", "Finland"],
      remote: true,
    });
  });
});
