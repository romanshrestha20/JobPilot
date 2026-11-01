import { describe, expect, it } from "vitest";
import { findSkillKeysInText } from "./skill-scan";

describe("findSkillKeysInText", () => {
  it("does not read a repeated name as a shorter one: two Node.js in one sentence are not JavaScript", () => {
    const sentence =
      "I have a strong foundation in Node.js and PostgreSQL, as shown by an order service in Node.js.";
    expect(findSkillKeysInText(sentence).sort()).toEqual(["node.js", "postgresql"]);
  });

  it("blanks every repetition of every spelling, in any case", () => {
    expect(findSkillKeysInText("Node.js, node.js and NODE.JS")).toEqual(["node.js"]);
    expect(findSkillKeysInText("TypeScript then TypeScript then TypeScript")).toEqual([
      "typescript",
    ]);
  });

  it("still finds a skill that is really there next to a repeated one", () => {
    expect(findSkillKeysInText("Node.js and Node.js, plus JavaScript.").sort()).toEqual([
      "javascript",
      "node.js",
    ]);
    expect(findSkillKeysInText("Node.js twice: Node.js. Also js.").sort()).toEqual([
      "javascript",
      "node.js",
    ]);
  });

  it("keeps the existing word-boundary rules", () => {
    expect(findSkillKeysInText("JavaScript only")).toEqual(["javascript"]);
    expect(findSkillKeysInText("Java and Java again")).toEqual(["java"]);
    expect(findSkillKeysInText("nothing here")).toEqual([]);
  });

  it("does not read ordinary English words as skills", () => {
    for (const sentence of [
      "Unlike the rest of the field, I focus on clarity.",
      "I deliver swift results.",
      "Each node in the pipeline is tested.",
      "A restful weekend, a rust stain, an angular shape and a flask of tea.",
    ]) {
      expect(findSkillKeysInText(sentence), sentence).toEqual([]);
    }
  });

  it("still finds those skills when they are written as names", () => {
    expect(
      findSkillKeysInText(
        "Built REST and RESTful services in Swift, Rust, Flask, Angular and Node.",
      ).sort(),
    ).toEqual(["angular", "flask", "node.js", "rest", "rust", "swift"]);
    // Spellings that are not ordinary words keep ignoring case.
    expect(findSkillKeysInText("built rest apis with nodejs").sort()).toEqual(["node.js", "rest"]);
  });

  it("reads each line on its own and returns each key once", () => {
    expect(findSkillKeysInText("Node.js\nNode.js\nPostgreSQL").sort()).toEqual([
      "node.js",
      "postgresql",
    ]);
  });
});
