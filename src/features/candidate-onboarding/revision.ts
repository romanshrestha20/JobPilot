import { z } from "zod";

export const profileRevisionSchema = z.bigint().nonnegative();
export type ProfileRevision = z.infer<typeof profileRevisionSchema>;

export type RevisionCheck =
  | { ok: true; current: ProfileRevision }
  | { ok: false; reason: "stale"; current: ProfileRevision; expected: ProfileRevision };

export function nextProfileRevision(current: ProfileRevision): ProfileRevision {
  return profileRevisionSchema.parse(current + BigInt(1));
}

export function checkProfileRevision(
  current: ProfileRevision,
  expected: ProfileRevision,
): RevisionCheck {
  return current === expected
    ? { ok: true, current }
    : { ok: false, reason: "stale", current, expected };
}

export type AtomicConfirmationPort<Suggestion, Result> = {
  apply(
    userId: string,
    suggestions: readonly Suggestion[],
    expectedRevision: ProfileRevision,
    idempotencyKey: string,
  ): Promise<Result>;
};

export type ConfirmationFailure =
  "not_found" | "stale" | "duplicate" | "conflict" | "invalid" | "already_applied";
