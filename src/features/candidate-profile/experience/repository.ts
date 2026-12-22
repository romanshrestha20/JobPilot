import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { EntryRepository } from "../entries";
import {
  type LinkedSkill,
  MAX_LINKED_SKILLS,
  fromStoredMonth,
  toStoredMonth,
} from "../entry-fields";
import {
  candidateExperience,
  candidateExperienceSkill,
  candidateProfile,
  candidateSkill,
} from "../schema";
import {
  type CandidateExperienceDto,
  EXPERIENCE_LIMITS,
  type ExperienceInput,
  type ExperienceKind,
} from "./validation";
import { guardRepository } from "@/lib/db-error";

export type CandidateExperienceRecord = typeof candidateExperience.$inferSelect & {
  skills: LinkedSkill[];
};

const toColumns = (data: ExperienceInput) => ({
  kind: data.kind,
  title: data.title,
  organisation: data.organisation,
  startMonth: `${data.startMonth}-01`,
  endMonth: toStoredMonth(data.endMonth),
  description: data.description,
});

async function bumpRevision(tx: Transaction, userId: string) {
  await tx
    .update(candidateProfile)
    .set({ revision: sql`${candidateProfile.revision} + 1`, updatedAt: sql`now()` })
    .where(eq(candidateProfile.userId, userId));
}

export function toExperienceDto(record: CandidateExperienceRecord): CandidateExperienceDto {
  return {
    id: record.id,
    kind: record.kind as ExperienceKind,
    title: record.title,
    organisation: record.organisation,
    startMonth: record.startMonth.slice(0, 7),
    endMonth: fromStoredMonth(record.endMonth),
    description: record.description,
    skills: record.skills,
    updatedAt: record.updatedAt,
  };
}

type Db = PostgresJsDatabase;
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Serializes writes of one user's entries for the rest of the transaction, then counts them, so
 * two simultaneous requests cannot both pass the limit. Different users never wait for each other.
 */
async function lockAndCount(tx: Transaction, userId: string): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"candidate_experience:" + userId}, 0))`,
  );
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(candidateExperience)
    .where(eq(candidateExperience.userId, userId));
  return count;
}

/**
 * Replaces an entry's skill links. Only skills the user owns are linked: a foreign or unknown id
 * is dropped here, and the composite foreign key would refuse it anyway.
 */
async function replaceSkillLinks(
  tx: Transaction,
  userId: string,
  experienceId: string,
  skillIds: string[],
) {
  await tx
    .delete(candidateExperienceSkill)
    .where(
      and(
        eq(candidateExperienceSkill.experienceId, experienceId),
        eq(candidateExperienceSkill.userId, userId),
      ),
    );
  if (skillIds.length === 0) return;
  const owned = await tx
    .select({ id: candidateSkill.id })
    .from(candidateSkill)
    .where(and(eq(candidateSkill.userId, userId), inArray(candidateSkill.id, skillIds)))
    .limit(MAX_LINKED_SKILLS);
  if (owned.length === 0) return;
  await tx
    .insert(candidateExperienceSkill)
    .values(owned.map(({ id }) => ({ experienceId, skillId: id, userId })));
}

/** The linked skills of the given entries, by entry id, sorted by name. */
async function skillsByEntry(
  q: Db | Transaction,
  userId: string,
  entryIds: string[],
): Promise<Map<string, LinkedSkill[]>> {
  const byEntry = new Map<string, LinkedSkill[]>();
  if (entryIds.length === 0) return byEntry;
  const rows = await q
    .select({
      entryId: candidateExperienceSkill.experienceId,
      id: candidateSkill.id,
      name: candidateSkill.displayName,
    })
    .from(candidateExperienceSkill)
    .innerJoin(
      candidateSkill,
      and(
        eq(candidateSkill.id, candidateExperienceSkill.skillId),
        eq(candidateSkill.userId, candidateExperienceSkill.userId),
      ),
    )
    .where(
      and(
        eq(candidateExperienceSkill.userId, userId),
        inArray(candidateExperienceSkill.experienceId, entryIds),
      ),
    )
    .orderBy(asc(sql`lower(${candidateSkill.displayName})`), asc(candidateSkill.id))
    // Bounded: at most the entry cap times the link cap.
    .limit(EXPERIENCE_LIMITS.maxEntries * MAX_LINKED_SKILLS);
  for (const { entryId, id, name } of rows) {
    byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), { id, name }]);
  }
  return byEntry;
}

async function withSkills(
  q: Db | Transaction,
  userId: string,
  row: typeof candidateExperience.$inferSelect,
): Promise<CandidateExperienceRecord> {
  return { ...row, skills: (await skillsByEntry(q, userId, [row.id])).get(row.id) ?? [] };
}

export function createExperienceRepository(
  db: PostgresJsDatabase,
): EntryRepository<ExperienceInput, CandidateExperienceRecord> {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async listByUserId(userId) {
      const rows = await db
        .select()
        .from(candidateExperience)
        .where(eq(candidateExperience.userId, userId))
        // Ongoing first, then the most recent: the usual CV order.
        .orderBy(
          sql`${candidateExperience.endMonth} desc nulls first`,
          desc(candidateExperience.startMonth),
          asc(candidateExperience.id),
        )
        // Bounded: a user can never hold more than the limit.
        .limit(EXPERIENCE_LIMITS.maxEntries);
      const skills = await skillsByEntry(
        db,
        userId,
        rows.map((row) => row.id),
      );
      return rows.map((row) => ({ ...row, skills: skills.get(row.id) ?? [] }));
    },

    async create(userId, data) {
      return db.transaction(async (tx) => {
        const count = await lockAndCount(tx, userId);
        if (count >= EXPERIENCE_LIMITS.maxEntries) {
          return { ok: false, reason: "limit_reached" } as const;
        }
        const [row] = await tx
          .insert(candidateExperience)
          .values({ userId, ...toColumns(data) })
          .returning();
        await replaceSkillLinks(tx, userId, row.id, data.skillIds);
        await bumpRevision(tx, userId);
        return { ok: true, entry: await withSkills(tx, userId, row) } as const;
      });
    },

    async update(userId, id, data) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(candidateExperience)
          .set({ ...toColumns(data), updatedAt: sql`now()` })
          // The owner is part of the WHERE clause: someone else's id matches nothing.
          .where(and(eq(candidateExperience.id, id), eq(candidateExperience.userId, userId)))
          .returning();
        if (!row) return null;
        await replaceSkillLinks(tx, userId, row.id, data.skillIds);
        await bumpRevision(tx, userId);
        return withSkills(tx, userId, row);
      });
    },

    async delete(userId, id) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .delete(candidateExperience)
          .where(and(eq(candidateExperience.id, id), eq(candidateExperience.userId, userId)))
          .returning({ id: candidateExperience.id });
        if (rows.length) await bumpRevision(tx, userId);
        return rows.length > 0;
      });
    },
  });
}
