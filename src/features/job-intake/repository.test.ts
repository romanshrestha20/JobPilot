import { describe, expect, it } from "vitest";
import { escapeLike } from "./repository";

describe("escapeLike", () => {
  it("makes LIKE wildcards literal", () => {
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("back\\slash")).toBe("back\\\\slash");
    expect(escapeLike("%_\\")).toBe("\\%\\_\\\\");
  });

  it("leaves ordinary text alone", () => {
    expect(escapeLike("Acme Oy (Helsinki)")).toBe("Acme Oy (Helsinki)");
  });
});
