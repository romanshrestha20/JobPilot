import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ requestAnalysisAction: vi.fn() }));

const { RequestAnalysisForm } = await import("./request-form");
const { EXTERNAL_ANALYSIS_NOTICE } = await import("./messages");

const JOB = "11111111-1111-4111-8111-111111111111";
// React escapes the apostrophe in the notice.
const NOTICE_HTML = EXTERNAL_ANALYSIS_NOTICE.replaceAll("'", "&#x27;");
const render = (external: boolean) =>
  renderToStaticMarkup(
    createElement(RequestAnalysisForm, { jobId: JOB, label: "Analyse job", external }),
  );

describe("RequestAnalysisForm", () => {
  it("with an external provider: says the text goes to Google and needs an unticked, required box", () => {
    const markup = render(true);
    expect(markup).toContain(NOTICE_HTML);
    expect(EXTERNAL_ANALYSIS_NOTICE).toMatch(/Google/);
    const box = markup.match(/<input[^>]*name="confirmExternal"[^>]*>/)?.[0] ?? "";
    expect(box).toContain('type="checkbox"');
    expect(box).toContain('value="yes"');
    expect(box).toContain("required");
    expect(box).not.toContain("checked");
  });

  it("with a local provider: no notice and no box", () => {
    const markup = render(false);
    expect(markup).not.toContain(NOTICE_HTML);
    expect(markup).not.toContain("confirmExternal");
  });
});
