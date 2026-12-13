import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/log";
import { toImportedJob } from "./adapters";
import { htmlToText } from "./html-text";
import { createJobImportService } from "./import-service";
import { createProvenanceSigner } from "./provenance";
import { matchJobLink } from "./sources";

const LEVER_ID = "5b0f8f2e-1a2b-4c3d-9e8f-0123456789ab";

describe("matchJobLink", () => {
  it("maps Greenhouse and Lever posting links to a fixed API address", () => {
    expect(matchJobLink("https://boards.greenhouse.io/Acme/jobs/4012345")).toMatchObject({
      source: "greenhouse",
      board: "acme",
      jobId: "4012345",
    });
    expect(
      String(matchJobLink("https://job-boards.greenhouse.io/acme/jobs/4012345?gh_src=x")?.api),
    ).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs/4012345");
    expect(String(matchJobLink(`https://jobs.lever.co/acme/${LEVER_ID}/apply`)?.api)).toBe(
      `https://api.lever.co/v0/postings/acme/${LEVER_ID}`,
    );
    expect(String(matchJobLink(`https://jobs.eu.lever.co/acme/${LEVER_ID}`)?.api)).toBe(
      `https://api.eu.lever.co/v0/postings/acme/${LEVER_ID}`,
    );
  });

  it("refuses everything else, including look-alikes and injected path segments", () => {
    for (const link of [
      "https://www.linkedin.com/jobs/view/123",
      "https://example.com/careers/123",
      "http://boards.greenhouse.io/acme/jobs/1",
      "https://boards.greenhouse.io.evil.com/acme/jobs/1",
      "https://user@boards.greenhouse.io/acme/jobs/1",
      "https://boards.greenhouse.io:444/acme/jobs/1",
      "https://boards.greenhouse.io/acme/jobs/1/../../admin",
      "https://boards.greenhouse.io/ac%2Fme/jobs/1",
      "https://boards.greenhouse.io/acme/jobs/abc",
      `https://jobs.lever.co/acme/${LEVER_ID}/extra/path`,
      "https://jobs.lever.co/acme/not-a-uuid",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(matchJobLink(link), link).toBeNull();
    }
  });
});

describe("htmlToText", () => {
  it("keeps text and structure, drops markup, scripts and comments, and decodes entities last", () => {
    expect(
      htmlToText(
        "<p>We build <b>APIs</b>.</p><script>alert(1)</script><!-- x --><ul><li>TypeScript</li><li>SQL &amp; Postgres</li></ul><p>&lt;img src=x onerror=alert(1)&gt;</p>",
      ),
    ).toBe("We build APIs.\n• TypeScript\n• SQL & Postgres\n\n<img src=x onerror=alert(1)>");
  });
});

describe("toImportedJob", () => {
  it("maps a Greenhouse answer (escaped HTML content) to plain form values", () => {
    const link = matchJobLink("https://boards.greenhouse.io/acme/jobs/1");
    if (!link) throw new Error("no link");
    const job = toImportedJob(link, "https://boards.greenhouse.io/acme/jobs/1", {
      title: "Backend Engineer",
      company_name: "Acme",
      location: { name: "Helsinki" },
      content:
        "&lt;p&gt;Build &amp;amp; run services.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Go&lt;/li&gt;&lt;/ul&gt;",
      absolute_url: "https://evil.example/phish",
    });
    expect(job).toEqual({
      source: "greenhouse",
      title: "Backend Engineer",
      company: "Acme",
      location: "Helsinki",
      description: "Build & run services.\n• Go",
      // An API link to another host is not trusted: the pasted link is kept.
      sourceUrl: "https://boards.greenhouse.io/acme/jobs/1",
    });
  });

  it("maps a Lever answer and leaves the employer for the user", () => {
    const link = matchJobLink(`https://jobs.lever.co/acme/${LEVER_ID}`);
    if (!link) throw new Error("no link");
    const job = toImportedJob(link, `https://jobs.lever.co/acme/${LEVER_ID}`, {
      text: "Data Engineer",
      categories: { location: "Remote" },
      descriptionPlain: "Join us.",
      lists: [{ text: "Requirements", content: "<li>Python</li><li>dbt</li>" }],
      hostedUrl: `https://jobs.lever.co/acme/${LEVER_ID}`,
    });
    expect(job).toMatchObject({
      title: "Data Engineer",
      company: "",
      location: "Remote",
      description: "Join us.\n\nRequirements\n• Python\n• dbt",
    });
  });

  it("refuses an answer of the wrong shape", () => {
    const link = matchJobLink("https://boards.greenhouse.io/acme/jobs/1");
    if (!link) throw new Error("no link");
    expect(toImportedJob(link, "x", { error: "nope" })).toBeNull();
    expect(toImportedJob(link, "x", "string")).toBeNull();
  });
});

describe("previewJobImport", () => {
  function setup(enabledSources: ("greenhouse" | "lever")[] = ["greenhouse", "lever"]) {
    const events: string[] = [];
    const audit = {
      record: vi.fn(async (_userId: string, event: string) => void events.push(event)),
      countSince: vi.fn(async () => events.length),
    };
    const getJson = vi.fn(async () => ({
      title: "Backend Engineer",
      company_name: "Acme",
      content: "",
    }));
    const lines: string[] = [];
    const service = createJobImportService({
      enabledSources,
      getJson,
      audit,
      secret: "s".repeat(40),
      logger: createLogger((_, line) => lines.push(line)),
    });
    return { service, getJson, audit, lines };
  }

  it("answers 'not supported' without any request for other sites and switched-off sources", async () => {
    const t = setup(["lever"]);
    expect(await t.service.previewJobImport({ id: "u1" }, "https://example.com/jobs/1")).toEqual({
      ok: false,
      reason: "not_supported",
    });
    expect(
      await t.service.previewJobImport({ id: "u1" }, "https://boards.greenhouse.io/acme/jobs/1"),
    ).toEqual({ ok: false, reason: "not_supported" });
    expect(t.getJson).not.toHaveBeenCalled();
    expect(t.audit.record).not.toHaveBeenCalled();
    // Each refusal is countable in the logs, by code only: the link never appears.
    const refused = t.lines
      .map((line) => JSON.parse(line))
      .filter((l) => l.event === "job.import_refused");
    expect(refused.map((l) => l.code)).toEqual(["not_supported", "not_supported"]);
    expect(t.lines.join("\n")).not.toMatch(/example\.com|greenhouse\.io/);
  });

  it("logs why a fetch was refused (for example a private address), while the user sees 'unavailable'", async () => {
    const t = setup();
    t.getJson.mockRejectedValue(Object.assign(new Error("x"), { reason: "blocked_address" }));
    expect(
      await t.service.previewJobImport({ id: "u1" }, "https://boards.greenhouse.io/acme/jobs/1"),
    ).toEqual({ ok: false, reason: "unavailable" });
    t.getJson.mockRejectedValue(new Error("Socket closed by 10.0.0.1"));
    await t.service.previewJobImport({ id: "u1" }, "https://boards.greenhouse.io/acme/jobs/1");
    const failed = t.lines
      .map((line) => JSON.parse(line))
      .filter((l) => l.event === "job.import_failed");
    expect(failed.map((l) => l.code)).toEqual(["blocked_address", "unknown"]);
    expect(t.lines.join("\n")).not.toContain("10.0.0.1");
  });

  it("prefills the form with a provenance token for this user and link, and logs no content", async () => {
    const t = setup();
    const result = await t.service.previewJobImport(
      { id: "u1" },
      "https://boards.greenhouse.io/acme/jobs/1",
    );
    expect(result).toMatchObject({
      ok: true,
      source: "greenhouse",
      values: { title: "Backend Engineer", company: "Acme" },
    });
    if (!result.ok) return;
    const url = result.values.sourceUrl;
    expect(t.service.verifyProvenance({ id: "u1" }, url, result.provenance)).toMatchObject({
      source: "greenhouse",
    });
    expect(t.service.verifyProvenance({ id: "u2" }, url, result.provenance)).toBeNull();
    expect(
      t.service.verifyProvenance({ id: "u1" }, "https://other.example/", result.provenance),
    ).toBeNull();
    expect(t.lines.join("\n")).not.toMatch(/Backend Engineer|acme\/jobs/);
  });

  it("limits imports per hour, counting failed requests too", async () => {
    const t = setup();
    t.getJson.mockRejectedValue(Object.assign(new Error("x"), { reason: "not_found" }));
    for (let i = 0; i < 30; i += 1) {
      expect(
        (await t.service.previewJobImport({ id: "u1" }, "https://boards.greenhouse.io/acme/jobs/1"))
          .ok,
      ).toBe(false);
    }
    expect(
      await t.service.previewJobImport({ id: "u1" }, "https://boards.greenhouse.io/acme/jobs/1"),
    ).toEqual({ ok: false, reason: "rate_limited" });
    expect(t.getJson).toHaveBeenCalledTimes(30);
  });
});

describe("provenance tokens", () => {
  it("expire after an hour and cannot be altered", () => {
    let now = new Date("2026-12-03T10:00:00Z");
    const signer = createProvenanceSigner("k".repeat(40), () => now);
    const token = signer.sign("u1", "lever", "https://jobs.lever.co/a/b");
    expect(signer.verify("u1", "https://jobs.lever.co/a/b", token)).toEqual({
      source: "lever",
      importedAt: now,
    });
    expect(
      signer.verify("u1", "https://jobs.lever.co/a/b", token.replace("lever", "greenhouse")),
    ).toBeNull();
    expect(signer.verify("u1", "https://jobs.lever.co/a/b", `${token}x`)).toBeNull();
    now = new Date("2026-12-03T11:00:01Z");
    expect(signer.verify("u1", "https://jobs.lever.co/a/b", token)).toBeNull();
  });
});
