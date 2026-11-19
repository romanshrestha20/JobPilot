/**
 * Duplicate detection for saved jobs. Deterministic and in code: two postings are the same when
 * their links point at the same page, or when their title and company read the same. It only
 * warns; the same title at one company can be two real openings, so the owner decides.
 */

/** Lower case, single spaces, no punctuation at the ends: "  Senior  Engineer. " → "senior engineer". */
export function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "");
}

// Query parameters that say where a click came from, not which job it is.
const TRACKING_PARAM =
  /^(?:utm_.*|gclid|fbclid|msclkid|mc_cid|mc_eid|_hs(?:enc|mi)|trk|trackingid|refid)$/iu;

/**
 * The part of a link that identifies the page: host without `www.` in lower case, the path without
 * a trailing slash, and the query without tracking parameters (sorted). The scheme and fragment are
 * ignored. Null for a value that is not an http(s) link.
 */
export function normalizeJobUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./u, "");
  const path = url.pathname.replace(/\/+$/u, "");
  const params = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAM.test(key))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = new URLSearchParams(params).toString();
  return `${host}${path}${query ? `?${query}` : ""}`;
}

/** The host of a link as `normalizeJobUrl` writes it, for narrowing the rows to compare. */
export function jobUrlHost(value: string): string | null {
  const normalized = normalizeJobUrl(value);
  return normalized === null ? null : normalized.split(/[/?]/u)[0];
}

export type DuplicateReason = "same_link" | "same_title_company";

export type DuplicateCandidate = {
  title: string;
  company: string;
  sourceUrl: string | null;
};

/** Why `existing` looks like the same posting as `incoming`, or null when it does not. */
export function duplicateReason(
  incoming: DuplicateCandidate,
  existing: DuplicateCandidate,
): DuplicateReason | null {
  if (incoming.sourceUrl && existing.sourceUrl) {
    const a = normalizeJobUrl(incoming.sourceUrl);
    if (a !== null && a === normalizeJobUrl(existing.sourceUrl)) return "same_link";
  }
  if (
    normalizeText(incoming.title) === normalizeText(existing.title) &&
    normalizeText(incoming.company) === normalizeText(existing.company)
  ) {
    return "same_title_company";
  }
  return null;
}
