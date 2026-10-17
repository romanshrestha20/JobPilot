import { describe, expect, it } from "vitest";
import {
  TRACKING_LIMITS,
  datesInputSchema,
  noteInputSchema,
  parseFollowUpFilter,
  parseSearchQuery,
} from "./validation";

describe("noteInputSchema", () => {
  it("trims, normalizes line endings and keeps the text otherwise as written", () => {
    expect(noteInputSchema.parse({ body: "  Called HR\r\nSpoke to Sam\t(recruiter)  " }).body).toBe(
      "Called HR\nSpoke to Sam\t(recruiter)",
    );
  });

  it("rejects an empty or whitespace-only note", () => {
    expect(noteInputSchema.safeParse({ body: "" }).success).toBe(false);
    expect(noteInputSchema.safeParse({ body: " \n\t " }).success).toBe(false);
  });

  it("rejects control characters (NUL included) and over-long notes", () => {
    expect(noteInputSchema.safeParse({ body: "a\u0000b" }).success).toBe(false);
    expect(noteInputSchema.safeParse({ body: "a\u001bb" }).success).toBe(false);
    expect(noteInputSchema.safeParse({ body: "x".repeat(TRACKING_LIMITS.noteBody) }).success).toBe(
      true,
    );
    expect(
      noteInputSchema.safeParse({ body: "x".repeat(TRACKING_LIMITS.noteBody + 1) }).success,
    ).toBe(false);
  });

  it("rejects unknown keys, so an owner or job id can never ride along", () => {
    expect(noteInputSchema.safeParse({ body: "ok", userId: "someone" }).success).toBe(false);
    expect(noteInputSchema.safeParse({ body: "ok", jobId: "x" }).success).toBe(false);
  });
});

describe("datesInputSchema", () => {
  it("accepts real dates and turns empty values into null", () => {
    expect(datesInputSchema.parse({ appliedOn: "2026-03-01", followUpOn: "" })).toEqual({
      appliedOn: "2026-03-01",
      followUpOn: null,
    });
    expect(datesInputSchema.parse({})).toEqual({ appliedOn: null, followUpOn: null });
    expect(datesInputSchema.parse({ appliedOn: null, followUpOn: null })).toEqual({
      appliedOn: null,
      followUpOn: null,
    });
  });

  it("accepts a leap day and the range limits", () => {
    for (const day of ["2028-02-29", "2000-01-01", "2100-12-31"]) {
      expect(datesInputSchema.safeParse({ appliedOn: day }).success).toBe(true);
    }
  });

  it("rejects impossible, malformed and out-of-range dates", () => {
    for (const bad of [
      "2026-02-30",
      "2027-02-29",
      "2026-13-01",
      "2026-00-10",
      "26-03-01",
      "2026/03/01",
      "2026-3-1",
      "1999-12-31",
      "2101-01-01",
      "2026-03-01T00:00:00Z",
      "tomorrow",
      " 2026-03-01 x",
    ]) {
      expect(datesInputSchema.safeParse({ appliedOn: bad }).success, bad).toBe(false);
      expect(datesInputSchema.safeParse({ followUpOn: bad }).success, bad).toBe(false);
    }
  });

  it("rejects unknown keys", () => {
    expect(datesInputSchema.safeParse({ appliedOn: "2026-03-01", status: "applied" }).success).toBe(
      false,
    );
  });
});

describe("filters from untrusted input", () => {
  it("knows exactly one follow-up filter", () => {
    expect(parseFollowUpFilter("due")).toBe("due");
    for (const other of [undefined, "", "DUE", "overdue", ["due"], 1, null]) {
      expect(parseFollowUpFilter(other)).toBeUndefined();
    }
  });

  it("cleans a search term and drops an empty one", () => {
    expect(parseSearchQuery("  Acme   Oy ")).toBe("Acme Oy");
    expect(parseSearchQuery("a\u0000b\nc")).toBe("a b c");
    expect(parseSearchQuery("   ")).toBeUndefined();
    expect(parseSearchQuery(undefined)).toBeUndefined();
    expect(parseSearchQuery(["a", "b"])).toBeUndefined();
    expect(parseSearchQuery(42)).toBeUndefined();
  });

  it("limits the length of a search term", () => {
    expect(parseSearchQuery("x".repeat(500))).toHaveLength(TRACKING_LIMITS.searchQuery);
  });
});
