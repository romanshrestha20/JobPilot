/**
 * The approved job sources (ADR 0018) and how a pasted link maps to their public API. The pasted
 * link is only parsed, never requested: a match yields identifiers checked against strict
 * patterns, and the API address is built here from a fixed host and those identifiers.
 */
export const JOB_SOURCES = ["greenhouse", "lever"] as const;
export type JobSource = (typeof JOB_SOURCES)[number];

export const JOB_SOURCE_LABELS: Record<JobSource, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
};

/** The only hosts the import fetcher may contact. */
export const JOB_API_HOSTS = [
  "boards-api.greenhouse.io",
  "api.lever.co",
  "api.eu.lever.co",
] as const;

export type JobLink =
  | { source: "greenhouse"; board: string; jobId: string; api: URL }
  | { source: "lever"; site: string; postingId: string; api: URL };

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/i;
const NUMERIC_ID = /^\d{1,20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GREENHOUSE_HOSTS = new Set(["boards.greenhouse.io", "job-boards.greenhouse.io"]);
const LEVER_HOSTS: Record<string, string> = {
  "jobs.lever.co": "api.lever.co",
  "jobs.eu.lever.co": "api.eu.lever.co",
};

/** The approved source a pasted link belongs to, or null (then: "not supported yet"). */
export function matchJobLink(input: string): JobLink | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  if (GREENHOUSE_HOSTS.has(host) && parts.length === 3 && parts[1] === "jobs") {
    const [board, , jobId] = parts;
    if (!SLUG.test(board) || !NUMERIC_ID.test(jobId)) return null;
    return {
      source: "greenhouse",
      board: board.toLowerCase(),
      jobId,
      api: new URL(
        `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.toLowerCase())}/jobs/${jobId}`,
      ),
    };
  }

  const leverApi = LEVER_HOSTS[host];
  if (leverApi && (parts.length === 2 || (parts.length === 3 && parts[2] === "apply"))) {
    const [site, postingId] = parts;
    if (!SLUG.test(site) || !UUID.test(postingId)) return null;
    return {
      source: "lever",
      site: site.toLowerCase(),
      postingId: postingId.toLowerCase(),
      api: new URL(
        `https://${leverApi}/v0/postings/${encodeURIComponent(site.toLowerCase())}/${postingId.toLowerCase()}`,
      ),
    };
  }
  return null;
}
