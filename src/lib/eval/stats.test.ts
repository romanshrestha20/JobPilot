import { describe, expect, it } from "vitest";
import {
  compareNumbers,
  mean,
  percentile,
  percentileIfEnough,
  rate,
  round4,
  sha256Hex,
  stableStringify,
  stdev,
} from "./stats";

describe("rate", () => {
  it("is null, not 0 and not 1, when there is nothing to divide by", () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(3, 0)).toBeNull();
  });
  it("divides otherwise", () => {
    expect(rate(1, 4)).toBe(0.25);
    expect(rate(0, 5)).toBe(0);
  });
});

describe("mean and stdev", () => {
  it("returns null for empty input", () => {
    expect(mean([])).toBeNull();
    expect(stdev([])).toBeNull();
    expect(stdev([5])).toBeNull();
  });
  it("computes the mean and the sample standard deviation", () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(round4(stdev([2, 4, 4, 4, 5, 5, 7, 9])!)).toBe(2.1381);
  });
});

describe("percentile (nearest rank)", () => {
  const ten = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  it("picks the smallest value covering at least p percent", () => {
    expect(percentile(ten, 50)).toBe(50);
    expect(percentile(ten, 90)).toBe(90);
    expect(percentile(ten, 95)).toBe(100);
    expect(percentile(ten, 100)).toBe(100);
    expect(percentile(ten, 0)).toBe(10);
  });
  it("does not depend on input order and does not change its input", () => {
    const input = [3, 1, 2];
    expect(percentile(input, 50)).toBe(2);
    expect(input).toEqual([3, 1, 2]);
  });
  it("is null for an empty sample and rejects an impossible percentile", () => {
    expect(percentile([], 50)).toBeNull();
    expect(() => percentile([1], 101)).toThrow(RangeError);
  });
  it("withholds a percentile when the sample is too small to support it", () => {
    expect(percentileIfEnough([1, 2, 3], 95, 20)).toBeNull();
    expect(
      percentileIfEnough(
        Array.from({ length: 20 }, (_, i) => i + 1),
        95,
        20,
      ),
    ).toBe(19);
  });
});

describe("round4", () => {
  it("rounds, removes negative zero and maps non-finite values to null", () => {
    expect(round4(0.123456)).toBe(0.1235);
    expect(Object.is(round4(-0.00001), 0)).toBe(true);
    expect(round4(Number.NaN)).toBeNull();
    expect(round4(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("stableStringify", () => {
  it("is independent of key order and rounds numbers", () => {
    const a = stableStringify({ b: 1.234567, a: { d: null, c: [0.1, 2] } });
    const b = stableStringify({ a: { c: [0.1, 2], d: null }, b: 1.234567 });
    expect(a).toBe(b);
    expect(JSON.parse(a)).toEqual({ a: { c: [0.1, 2], d: null }, b: 1.2346 });
  });
  it("drops undefined, keeps null, and refuses values JSON cannot hold", () => {
    expect(JSON.parse(stableStringify({ a: undefined, b: null }))).toEqual({ b: null });
    expect(() => stableStringify({ f: () => 1 })).toThrow(TypeError);
  });
});

describe("compareNumbers", () => {
  it("reports every numeric leaf that differs, by path, and ignores strings and equal values", () => {
    const a = { x: { rate: 0.5, n: 4, label: "a" }, list: [1, 2], gone: 3 };
    const b = { x: { rate: 0.75, n: 4, label: "b" }, list: [1, 5], added: 7 };
    expect(compareNumbers(a, b)).toEqual([
      { path: "added", a: null, b: 7, delta: null },
      { path: "gone", a: 3, b: null, delta: null },
      { path: "list[1]", a: 2, b: 5, delta: 3 },
      { path: "x.rate", a: 0.5, b: 0.75, delta: 0.25 },
    ]);
  });
  it("finds nothing between identical reports", () => {
    expect(compareNumbers({ a: 1, b: [2] }, { a: 1, b: [2] })).toEqual([]);
  });
});

describe("sha256Hex", () => {
  it("is a stable 64-character digest", () => {
    expect(sha256Hex("a")).toBe("ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
  });
});
