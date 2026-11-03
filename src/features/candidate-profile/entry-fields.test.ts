import { describe, expect, it } from "vitest";
import {
  formatMonthRange,
  fromStoredMonth,
  optionalMonth,
  optionalText,
  requiredLine,
  requiredMonth,
  toStoredMonth,
} from "./entry-fields";

describe("months", () => {
  it("accepts YYYY-MM and trims it", () => {
    expect(requiredMonth.parse(" 2024-05 ")).toBe("2024-05");
    expect(optionalMonth.parse("1950-01")).toBe("1950-01");
    expect(optionalMonth.parse("2100-12")).toBe("2100-12");
  });

  it("treats an empty or missing optional month as not given", () => {
    expect(optionalMonth.parse("")).toBeNull();
    expect(optionalMonth.parse("   ")).toBeNull();
    expect(optionalMonth.parse(null)).toBeNull();
  });

  it("requires a start month where one is required", () => {
    expect(requiredMonth.safeParse("").success).toBe(false);
  });

  it.each([
    "2024-5",
    "2024-13",
    "2024-00",
    "24-05",
    "2024-05-01",
    "May 2024",
    "1949-12",
    "2101-01",
  ])("rejects %s", (value) => {
    expect(optionalMonth.safeParse(value).success).toBe(false);
  });

  it("stores a month as its first day and reads it back", () => {
    expect(toStoredMonth("2024-05")).toBe("2024-05-01");
    expect(toStoredMonth(null)).toBeNull();
    expect(fromStoredMonth("2024-05-01")).toBe("2024-05");
    expect(fromStoredMonth(null)).toBeNull();
  });

  it("formats ranges without depending on the time zone", () => {
    expect(formatMonthRange("2024-05", null)).toBe("May 2024 – Present");
    expect(formatMonthRange("2023-01", "2024-12")).toBe("Jan 2023 – Dec 2024");
    expect(formatMonthRange(null, "2024-06")).toBe("Until Jun 2024");
    expect(formatMonthRange(null, null)).toBeNull();
  });
});

describe("text rules", () => {
  const line = requiredLine(5, "Enter it.");
  const text = optionalText(5, { multiline: true });
  const optionalLine = optionalText(5, { multiline: false });

  it("trims and enforces the length", () => {
    expect(line.parse("  abc ")).toBe("abc");
    expect(line.safeParse("   ").error?.issues[0].message).toBe("Enter it.");
    expect(line.safeParse("abcdef").success).toBe(false);
  });

  it("turns an empty optional text into null", () => {
    expect(text.parse("  ")).toBeNull();
    expect(text.parse(null)).toBeNull();
  });

  it("allows line breaks only in multi-line text", () => {
    expect(text.parse("a\nb")).toBe("a\nb");
    expect(optionalLine.safeParse("a\nb").success).toBe(false);
    expect(line.safeParse("a\tb").success).toBe(false);
  });

  it("rejects control and format characters", () => {
    expect(text.safeParse("a\u0000b").success).toBe(false);
    expect(line.safeParse("a‮b").success).toBe(false);
  });
});
