import { z } from "zod";
import { JOB_LIMITS } from "../validation";
import { decodeEntities, htmlToText } from "./html-text";
import type { JobLink, JobSource } from "./sources";

/** A posting read from an approved API, ready to prefill the "Add a job" form for review. */
export type ImportedJob = {
  source: JobSource;
  title: string;
  company: string;
  location: string;
  description: string;
  /** The posting's own page on the source, or the pasted link. */
  sourceUrl: string;
};

const line = (value: string | null | undefined, max: number) =>
  decodeEntities(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const description = (text: string) => text.slice(0, JOB_LIMITS.description).trim();

/** A posting link from the API is used only if it is https on the source's own job-board host. */
function postingUrl(candidate: unknown, hosts: string[], fallback: string): string {
  if (typeof candidate !== "string") return fallback;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" && hosts.includes(url.hostname) && !url.username
      ? url.href.slice(0, JOB_LIMITS.sourceUrl)
      : fallback;
  } catch {
    return fallback;
  }
}

// Greenhouse Job Board API, GET /v1/boards/{board}/jobs/{id}. `content` is HTML, entity-escaped.
const greenhouseJob = z.object({
  title: z.string().max(1000),
  company_name: z.string().max(1000).nullish(),
  location: z.object({ name: z.string().max(1000).nullish() }).nullish(),
  content: z.string().max(500_000).nullish(),
  absolute_url: z.string().max(5000).nullish(),
});

// Lever Postings API, GET /v0/postings/{site}/{id}.
const leverPosting = z.object({
  text: z.string().max(1000),
  categories: z
    .object({ location: z.string().max(1000).nullish(), team: z.string().max(1000).nullish() })
    .nullish(),
  descriptionPlain: z.string().max(500_000).nullish(),
  lists: z
    .array(
      z.object({
        text: z.string().max(1000).nullish(),
        content: z.string().max(200_000).nullish(),
      }),
    )
    .max(50)
    .nullish(),
  additionalPlain: z.string().max(200_000).nullish(),
  hostedUrl: z.string().max(5000).nullish(),
});

/** Maps an API answer to a job draft, or null when the answer is not the expected shape. */
export function toImportedJob(link: JobLink, pastedUrl: string, data: unknown): ImportedJob | null {
  if (link.source === "greenhouse") {
    const parsed = greenhouseJob.safeParse(data);
    if (!parsed.success) return null;
    const job = parsed.data;
    return {
      source: "greenhouse",
      title: line(job.title, JOB_LIMITS.title),
      // Greenhouse includes the employer's name; without it the user fills it in.
      company: line(job.company_name, JOB_LIMITS.company),
      location: line(job.location?.name, JOB_LIMITS.location),
      // The content is HTML escaped once more: decode to HTML, then reduce to text.
      description: description(htmlToText(decodeEntities(job.content ?? ""))),
      sourceUrl: postingUrl(
        job.absolute_url,
        ["boards.greenhouse.io", "job-boards.greenhouse.io"],
        pastedUrl,
      ),
    };
  }
  const parsed = leverPosting.safeParse(data);
  if (!parsed.success) return null;
  const posting = parsed.data;
  const sections = (posting.lists ?? []).map((list) =>
    [line(list.text, 200), htmlToText(list.content ?? "")].filter(Boolean).join("\n"),
  );
  return {
    source: "lever",
    title: line(posting.text, JOB_LIMITS.title),
    // The Lever posting has no employer name; the user fills it in.
    company: "",
    location: line(posting.categories?.location, JOB_LIMITS.location),
    description: description(
      [posting.descriptionPlain ?? "", ...sections, posting.additionalPlain ?? ""]
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n\n"),
    ),
    sourceUrl: postingUrl(posting.hostedUrl, ["jobs.lever.co", "jobs.eu.lever.co"], pastedUrl),
  };
}
