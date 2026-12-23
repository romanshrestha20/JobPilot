import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./drafts-panel.tsx", import.meta.url), "utf8");

describe("draft page polling", () => {
  it("mounts one controller outside the per-kind draft sections", () => {
    expect(source.match(/<DraftPoller\b/g)).toHaveLength(1);
    expect(source).toContain(
      '<DraftPoller key={active ? "active" : "inactive"} active={active} />',
    );
    expect(source).not.toContain("<DraftPoller />");
  });
});
