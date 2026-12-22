import { describe, expect, it } from "vitest";
import { createFakeCandidateProvider } from "./fake-provider.testkit";
import { SYNTHETIC_REVIEW_RESPONSE } from "./fixtures.testkit";

describe("synthetic onboarding provider", () => {
  it("returns fixture data and records only the test input", async () => {
    const provider = createFakeCandidateProvider(SYNTHETIC_REVIEW_RESPONSE);
    await expect(provider.generate("synthetic message")).resolves.toEqual(
      SYNTHETIC_REVIEW_RESPONSE,
    );
    expect(provider.provider).toBe("ollama");
    expect(provider.calls).toEqual(["synthetic message"]);
  });
});
