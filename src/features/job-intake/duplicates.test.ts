import { describe, expect, it } from "vitest";
import { duplicateReason, jobUrlHost, normalizeJobUrl, normalizeText } from "./duplicates";

describe("normalizeText", () => {
  it("ignores case, repeated spaces and punctuation at the ends", () => {
    expect(normalizeText("  Senior   Backend Engineer. ")).toBe("senior backend engineer");
    expect(normalizeText("Acme Oy")).toBe(normalizeText("ACME  oy"));
    // Inside the text punctuation counts: "C++" and "C" are different jobs.
    expect(normalizeText("C++ developer")).not.toBe(normalizeText("C developer"));
  });
});

describe("normalizeJobUrl", () => {
  it("keeps what identifies the page and drops what does not", () => {
    const base = "jobs.example.com/acme/123";
    expect(normalizeJobUrl("https://jobs.example.com/acme/123")).toBe(base);
    expect(normalizeJobUrl("http://WWW.Jobs.Example.com/acme/123/")).toBe(base);
    expect(normalizeJobUrl("https://jobs.example.com/acme/123#apply")).toBe(base);
    expect(normalizeJobUrl("https://jobs.example.com/acme/123?utm_source=x&gclid=y")).toBe(base);
  });

  it("keeps a query that names the job, in a stable order", () => {
    expect(normalizeJobUrl("https://ats.example.com/view?b=2&jobId=7")).toBe(
      normalizeJobUrl("https://ats.example.com/view?jobId=7&b=2&utm_medium=mail"),
    );
    expect(normalizeJobUrl("https://ats.example.com/view?jobId=7")).not.toBe(
      normalizeJobUrl("https://ats.example.com/view?jobId=8"),
    );
  });

  it("is null for anything that is not an http(s) link", () => {
    expect(normalizeJobUrl("not a link")).toBeNull();
    expect(normalizeJobUrl("ftp://example.com/job")).toBeNull();
    expect(jobUrlHost("https://www.example.com/a?b=1")).toBe("example.com");
    expect(jobUrlHost("nope")).toBeNull();
  });
});

describe("duplicateReason", () => {
  const job = { title: "Data Analyst", company: "Acme", sourceUrl: null };

  it("matches the same link first, whatever the titles say", () => {
    expect(
      duplicateReason(
        { ...job, sourceUrl: "https://example.com/jobs/1?utm_source=a" },
        {
          title: "Analyst (renamed)",
          company: "Other",
          sourceUrl: "http://www.example.com/jobs/1/",
        },
      ),
    ).toBe("same_link");
  });

  it("matches the same title and company written differently", () => {
    expect(
      duplicateReason(job, { title: " data analyst.", company: "ACME", sourceUrl: null }),
    ).toBe("same_title_company");
  });

  it("does not match another role at the same company or the same role elsewhere", () => {
    expect(duplicateReason(job, { ...job, title: "Senior Data Analyst" })).toBeNull();
    expect(duplicateReason(job, { ...job, company: "Acme Labs" })).toBeNull();
    expect(
      duplicateReason(
        { ...job, title: "A", sourceUrl: "https://example.com/jobs/1" },
        { ...job, title: "B", sourceUrl: "https://example.com/jobs/2" },
      ),
    ).toBeNull();
  });
});
