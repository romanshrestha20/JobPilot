import type { ZodError, ZodType } from "zod";
import { entryIdSchema } from "./entry-fields";

/**
 * The shared shape of the profile's entries (experience, education, projects; ADR 0008). Each
 * entry type has its own table, validation and repository; the use cases are the same for all
 * three, so they are written once here.
 */

export type CreateEntryOutcome<Row> =
  { ok: true; entry: Row } | { ok: false; reason: "limit_reached" };

/**
 * Persistence port. Every operation is keyed by the owner's user id; an entry can only be
 * reached together with its owner, so there is no lookup by entry id alone.
 */
export interface EntryRepository<Input, Row> {
  listByUserId(userId: string): Promise<Row[]>;
  create(userId: string, data: Input): Promise<CreateEntryOutcome<Row>>;
  /** `null` when the id is missing or someone else's. */
  update(userId: string, id: string, data: Input): Promise<Row | null>;
  delete(userId: string, id: string): Promise<boolean>;
}

type Issues = ZodError["issues"];

export type AddEntryResult<Dto> =
  | { ok: true; entry: Dto }
  | { ok: false; reason: "invalid"; errors: Issues }
  | { ok: false; reason: "limit_reached" };

export type UpdateEntryResult<Dto> =
  | { ok: true; entry: Dto }
  | { ok: false; reason: "invalid"; errors: Issues }
  | { ok: false; reason: "not_found" };

/**
 * Use cases for the signed-in user's own entries of one type. Callers pass the authenticated
 * user (from `requireUser`); the user id is never taken from request input, and an entry id from
 * the client is only ever combined with that user id.
 */
export function createEntryService<Input, Row, Dto>({
  schema,
  repository,
  toDto,
}: {
  schema: ZodType<Input>;
  repository: EntryRepository<Input, Row>;
  toDto: (row: Row) => Dto;
}) {
  return {
    async list(user: { id: string }): Promise<Dto[]> {
      return (await repository.listByUserId(user.id)).map(toDto);
    },

    async add(user: { id: string }, input: unknown): Promise<AddEntryResult<Dto>> {
      const parsed = schema.safeParse(input);
      if (!parsed.success) return { ok: false, reason: "invalid", errors: parsed.error.issues };

      const outcome = await repository.create(user.id, parsed.data);
      return outcome.ok ? { ok: true, entry: toDto(outcome.entry) } : outcome;
    },

    async update(
      user: { id: string },
      id: string,
      input: unknown,
    ): Promise<UpdateEntryResult<Dto>> {
      // A malformed id is indistinguishable from a missing or foreign one.
      if (!entryIdSchema.safeParse(id).success) return { ok: false, reason: "not_found" };
      const parsed = schema.safeParse(input);
      if (!parsed.success) return { ok: false, reason: "invalid", errors: parsed.error.issues };

      const row = await repository.update(user.id, id, parsed.data);
      return row ? { ok: true, entry: toDto(row) } : { ok: false, reason: "not_found" };
    },

    async remove(user: { id: string }, id: string): Promise<boolean> {
      if (!entryIdSchema.safeParse(id).success) return false;
      return repository.delete(user.id, id);
    },
  };
}
