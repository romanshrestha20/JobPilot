/**
 * The fixed vocabulary of `audit_event` (src/lib/schema.ts). The database repeats both lists as
 * CHECK constraints, so a new event needs a migration.
 */
export const AUDIT_EVENTS = [
  "auth.account_linked",
  "auth.account_unlinked",
  "cv.uploaded",
  "cv.ready",
  "cv.rejected",
  "cv.applied",
  "cv.dismissed",
  "cv.deleted",
  "cv.purged",
  "job.import_fetched",
  "job.imported",
] as const;
export type AuditEventName = (typeof AUDIT_EVENTS)[number];

/** Labels for the `provider` column: identity providers and job sources. */
export const AUDIT_PROVIDERS = [
  "google",
  "linkedin",
  "greenhouse",
  "lever",
  "arbeitnow",
  "remotive",
] as const;
export type AuditProvider = (typeof AUDIT_PROVIDERS)[number];

export function isAuditProvider(value: unknown): value is AuditProvider {
  return typeof value === "string" && (AUDIT_PROVIDERS as readonly string[]).includes(value);
}
