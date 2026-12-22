import { describe, expect, it } from "vitest";
import { assertSessionTransition, canTransitionSession } from "./session";

describe("onboarding session lifecycle", () => {
  it("supports pause, skip, resume and completion", () => {
    expect(canTransitionSession("active", "paused")).toBe(true);
    expect(canTransitionSession("active", "skipped")).toBe(true);
    expect(canTransitionSession("skipped", "active")).toBe(true);
    expect(canTransitionSession("skipped", "completed")).toBe(true);
  });

  it("does not reopen completed or deleted sessions", () => {
    expect(canTransitionSession("completed", "active")).toBe(false);
    expect(canTransitionSession("deleted", "active")).toBe(false);
    expect(() => assertSessionTransition("completed", "active")).toThrow(
      "invalid_onboarding_session_transition",
    );
  });
});
