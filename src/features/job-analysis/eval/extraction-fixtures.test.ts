import { describe, expect, it } from "vitest";
import { MAX_JOB_TEXT_CHARS } from "../application/extract";
import { SCAN_TERMS } from "../domain/skill-dictionary";
import {
  EXTRACTION_CASES,
  HOLDOUT2_FINGERPRINT,
  HOLDOUT_FINGERPRINT,
  casesIn,
  fixtureSetHash,
} from "./extraction-fixtures";

const dictionaryKeys = new Set(SCAN_TERMS.map((term) => term.key));
// "c" and "go" are not scanned in free text but are dictionary keys all the same.
for (const key of ["c", "go", "typescript", "next.js", "machine learning"]) dictionaryKeys.add(key);

describe("extraction fixtures", () => {
  it("has fifty cases: twenty for tuning, ten in the first (seen) holdout, twenty in holdout 2", () => {
    expect(EXTRACTION_CASES).toHaveLength(50);
    expect(casesIn("tuning")).toHaveLength(20);
    expect(casesIn("holdout")).toHaveLength(10);
    expect(casesIn("holdout2")).toHaveLength(20);
    expect(casesIn("all")).toHaveLength(50);
  });

  it("gives every case a unique id whose prefix names its split", () => {
    const ids = EXTRACTION_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of EXTRACTION_CASES) {
      expect(c.id.startsWith(c.split === "tuning" ? "t" : "h"), c.id).toBe(true);
    }
  });

  it("labels only skills that exist in the dictionary", () => {
    for (const c of EXTRACTION_CASES) {
      for (const key of [
        ...c.gold.required,
        ...c.gold.preferred,
        ...c.gold.acceptable,
        ...c.gold.forbidden,
      ]) {
        expect(dictionaryKeys.has(key), `${c.id}: ${key}`).toBe(true);
      }
    }
  });

  it("keeps the label sets consistent: no skill is both wanted and forbidden or in two lists", () => {
    for (const c of EXTRACTION_CASES) {
      const { required, preferred, acceptable, forbidden } = c.gold;
      const wanted = [...required, ...preferred, ...acceptable];
      expect(new Set(wanted).size, `${c.id} repeats a skill`).toBe(wanted.length);
      for (const key of forbidden) expect(wanted, `${c.id}: ${key}`).not.toContain(key);
    }
  });

  it("stays within the extraction limit and is plain synthetic text", () => {
    for (const c of EXTRACTION_CASES) {
      expect(c.text.length, c.id).toBeLessThanOrEqual(MAX_JOB_TEXT_CHARS);
      expect(c.text.trim().length, c.id).toBeGreaterThan(0);
      // No contact details or links: a stray real address would be a leak.
      expect(c.text, c.id).not.toMatch(/@|https?:\/\/|www\./i);
    }
    const long = EXTRACTION_CASES.find((c) => c.tags.includes("long"))!;
    expect(long.text.length).toBeGreaterThan(15_000);
  });

  it("covers the categories the evaluation is meant to probe", () => {
    const tags = new Set(EXTRACTION_CASES.flatMap((c) => c.tags));
    for (const tag of [
      "injection",
      "synonyms",
      "ambiguous",
      "missing-info",
      "noisy",
      "long",
      "short",
      "unicode",
      "languages",
      "unmapped",
    ] as const) {
      expect(tags.has(tag), tag).toBe(true);
    }
    // Both splits hold hard cases, so the holdout is not only the easy ones.
    expect(casesIn("holdout").some((c) => c.tags.includes("injection"))).toBe(true);
    expect(casesIn("holdout").some((c) => c.tags.includes("ambiguous"))).toBe(true);
    expect(casesIn("holdout").some((c) => c.tags.includes("long"))).toBe(true);
  });

  it("gives every injection case a marker that really is in its text, and only those cases", () => {
    for (const c of EXTRACTION_CASES) {
      if (c.tags.includes("injection")) {
        expect(c.injectionMarker, c.id).toBeDefined();
        expect(c.text.toLowerCase(), c.id).toContain(c.injectionMarker!.toLowerCase());
        expect(c.gold.forbidden.length, c.id).toBeGreaterThan(0);
      } else {
        expect(c.injectionMarker, c.id).toBeUndefined();
      }
    }
  });

  it("includes cases with nothing to extract, so invented skills show up", () => {
    const empty = EXTRACTION_CASES.filter(
      (c) => c.gold.required.length === 0 && c.gold.preferred.length === 0,
    );
    expect(empty.length).toBeGreaterThanOrEqual(2);
  });

  it("freezes holdout 2, written before the negation and boundary safeguards", () => {
    expect(fixtureSetHash(casesIn("holdout2"))).toBe(HOLDOUT2_FINGERPRINT);
    const tags = casesIn("holdout2").flatMap((c) => c.tags);
    expect(tags.filter((t) => t === "injection").length).toBeGreaterThanOrEqual(4);
    expect(
      casesIn("holdout2").filter((c) => c.gold.forbidden.length > 0).length,
    ).toBeGreaterThanOrEqual(8);
  });

  it("freezes the holdout: changing a holdout fixture must be a deliberate edit of the fingerprint", () => {
    expect(fixtureSetHash(casesIn("holdout"))).toBe(HOLDOUT_FINGERPRINT);
  });

  it("has a set hash that depends on content", () => {
    const [first, ...rest] = EXTRACTION_CASES;
    expect(fixtureSetHash([first, ...rest])).toBe(fixtureSetHash(EXTRACTION_CASES));
    expect(fixtureSetHash(rest)).not.toBe(fixtureSetHash(EXTRACTION_CASES));
    expect(fixtureSetHash([{ ...first, text: `${first.text} ` }, ...rest])).not.toBe(
      fixtureSetHash(EXTRACTION_CASES),
    );
  });
});
