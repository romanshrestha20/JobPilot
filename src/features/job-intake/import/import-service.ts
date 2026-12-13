import type { AuditRepository } from "@/lib/audit";
import { type Logger, log as defaultLogger } from "@/lib/log";
import type { JobFormValues } from "../form";
import { toImportedJob } from "./adapters";
import { createProvenanceSigner } from "./provenance";
import { type JobSource, matchJobLink } from "./sources";

/** Imports per user per hour (ADR 0018, decision 7). */
export const JOB_IMPORTS_PER_HOUR = 30;

export type ImportPreview =
  | { ok: true; source: JobSource; values: JobFormValues; provenance: string }
  | {
      ok: false;
      reason: "invalid_link" | "not_supported" | "not_found" | "unavailable" | "rate_limited";
    };

export type ImportDeps = {
  /** Sources the owner has switched on (`JOB_IMPORT_SOURCES`). */
  enabledSources: readonly JobSource[];
  /** The hardened fetcher (`createPublicJsonFetch` with the source API hosts). */
  getJson: (url: URL) => Promise<unknown>;
  audit: Pick<AuditRepository, "record" | "countSince">;
  secret: string;
  now?: () => Date;
  logger?: Logger;
};

/**
 * Fills the "Add a job" form from a pasted link (ADR 0018). Nothing is saved here: the user
 * reviews the form and saves it as usual. A link that is not a switched-on source is answered
 * with `not_supported` before any request is made. Neither the link nor the posting is logged.
 */
export function createJobImportService(deps: ImportDeps) {
  const now = deps.now ?? (() => new Date());
  const logger = deps.logger ?? defaultLogger;
  const signer = createProvenanceSigner(deps.secret, now);

  return {
    async previewJobImport(user: { id: string }, pasted: string): Promise<ImportPreview> {
      // Refusals are logged by code only (never the link), so blocked attempts can be counted.
      const refuse = (reason: "invalid_link" | "not_supported" | "rate_limited") => {
        logger.info({ event: "job.import_refused", code: reason, userId: user.id });
        return { ok: false as const, reason };
      };
      if (typeof pasted !== "string" || pasted.trim() === "" || pasted.length > 2048) {
        return refuse("invalid_link");
      }
      const link = matchJobLink(pasted);
      if (!link || !deps.enabledSources.includes(link.source)) return refuse("not_supported");

      const since = new Date(now().getTime() - 60 * 60_000);
      if (
        (await deps.audit.countSince(user.id, "job.import_fetched", since)) >= JOB_IMPORTS_PER_HOUR
      ) {
        return refuse("rate_limited");
      }
      // Counted before the request, so failed requests count too.
      await deps.audit.record(user.id, "job.import_fetched", { provider: link.source });

      let data: unknown;
      try {
        data = await deps.getJson(link.api);
      } catch (error) {
        const detail = (error as { reason?: unknown }).reason;
        const reason = detail === "not_found" ? "not_found" : "unavailable";
        logger.warn({
          event: "job.import_failed",
          // The fetch's own refusal (`host`, `resolution`, `status`, `too_large`, ...), which the
          // user sees only as "unavailable". A fixed code, never a message or the address.
          code: typeof detail === "string" && /^[a-z_]{1,32}$/.test(detail) ? detail : "unknown",
          provider: link.source,
          userId: user.id,
        });
        return { ok: false, reason };
      }
      const job = toImportedJob(link, pasted.trim(), data);
      if (!job || !job.title) {
        logger.warn({
          event: "job.import_failed",
          code: "unexpected_answer",
          provider: link.source,
          userId: user.id,
        });
        return { ok: false, reason: "unavailable" };
      }
      logger.info({ event: "job.import_previewed", provider: link.source, userId: user.id });
      return {
        ok: true,
        source: job.source,
        values: {
          title: job.title,
          company: job.company,
          location: job.location,
          sourceUrl: job.sourceUrl,
          category: "",
          deadlineOn: "",
          description: job.description,
        },
        provenance: signer.sign(user.id, job.source, job.sourceUrl),
      };
    },

    /** The import a saved form may claim, or null (see `provenance.ts`). */
    verifyProvenance(user: { id: string }, sourceUrl: string | null, token: unknown) {
      return signer.verify(user.id, sourceUrl, token);
    },
  };
}

export const IMPORT_MESSAGES: Record<Exclude<ImportPreview, { ok: true }>["reason"], string> = {
  invalid_link: "Paste the full link to a job posting, starting with https://.",
  not_supported:
    "This job source is not supported yet. Only Greenhouse and Lever job links can be imported, when they are switched on. Enter the job by hand below.",
  not_found: "That posting was not found. It may have been closed or removed.",
  unavailable: "The job board could not be reached. Try again later, or enter the job by hand.",
  rate_limited:
    "You have imported 30 jobs in the last hour. Try again later, or enter the job by hand.",
};
