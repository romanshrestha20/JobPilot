import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { EntryRepository } from "../entries";
import {
  type LinkedSkill,
  MAX_LINKED_SKILLS,
  fromStoredMonth,
  toStoredMonth,
} from "../entry-fields";
import {
  candidateProject,
  candidateProjectSkill,
  candidateProfile,
  candidateSkill,
} from "../schema";
import { type CandidateProjectDto, PROJECT_LIMITS, type ProjectInput } from "./validation";
import { guardRepository } from "@/lib/db-error";

export type CandidateProjectRecord = typeof candidateProject.$inferSelect & {
  skills: LinkedSkill[];
};

const toColumns = (data: ProjectInput) => ({
  name: data.name,
  contribution: data.contribution,
  description: data.description,
  url: data.url,
  startMonth: toStoredMonth(data.startMonth),
  endMonth: toStoredMonth(data.endMonth),
});

async function bumpRevision(tx: Transaction, userId: string) {
  await tx
    .update(candidateProfile)
    .set({ revision: sql`${candidateProfile.revision} + 1`, updatedAt: sql`now()` })
    .where(eq(candidateProfile.userId, userId));
}

export function toProjectDto(record: CandidateProjectRecord): CandidateProjectDto {
  return {
    id: record.id,
    name: record.name,
    contribution: record.contribution,
    description: record.description,
    url: record.url,
    startMonth: fromStoredMonth(record.startMonth),
    endMonth: fromStoredMonth(record.endMonth),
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
    sql`select pg_advisory_xact_lock(hashtextextended(${"candidate_project:" + userId}, 0))`,
  );
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(candidateProject)
    .where(eq(candidateProject.userId, userId));
  return count;
}

/**
 * Replaces an entry's skill links. Only skills the user owns are linked: a foreign or unknown id
 * is dropped here, and the composite foreign key would refuse it anyway.
 */
async function replaceSkillLinks(
  tx: Transaction,
  userId: string,
  projectId: string,
  skillIds: string[],
) {
  await tx
    .delete(candidateProjectSkill)
    .where(
      and(eq(candidateProjectSkill.projectId, projectId), eq(candidateProjectSkill.userId, userId)),
    );
  if (skillIds.length === 0) return;
  const owned = await tx
    .select({ id: candidateSkill.id })
    .from(candidateSkill)
    .where(and(eq(candidateSkill.userId, userId), inArray(candidateSkill.id, skillIds)))
    .limit(MAX_LINKED_SKILLS);
  if (owned.length === 0) return;
  await tx
    .insert(candidateProjectSkill)
    .values(owned.map(({ id }) => ({ projectId, skillId: id, userId })));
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
      entryId: candidateProjectSkill.projectId,
      id: candidateSkill.id,
      name: candidateSkill.displayName,
    })
    .from(candidateProjectSkill)
    .innerJoin(
      candidateSkill,
      and(
        eq(candidateSkill.id, candidateProjectSkill.skillId),
        eq(candidateSkill.userId, candidateProjectSkill.userId),
      ),
    )
    .where(
      and(
        eq(candidateProjectSkill.userId, userId),
        inArray(candidateProjectSkill.projectId, entryIds),
      ),
    )
    .orderBy(asc(sql`lower(${candidateSkill.displayName})`), asc(candidateSkill.id))
    // Bounded: at most the entry cap times the link cap.
    .limit(PROJECT_LIMITS.maxEntries * MAX_LINKED_SKILLS);
  for (const { entryId, id, name } of rows) {
    byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), { id, name }]);
  }
  return byEntry;
}

async function withSkills(
  q: Db | Transaction,
  userId: string,
  row: typeof candidateProject.$inferSelect,
): Promise<CandidateProjectRecord> {
  return { ...row, skills: (await skillsByEntry(q, userId, [row.id])).get(row.id) ?? [] };
}

export function createProjectRepository(
  db: PostgresJsDatabase,
): EntryRepository<ProjectInput, CandidateProjectRecord> {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async listByUserId(userId) {
      const rows = await db
        .select()
        .from(candidateProject)
        .where(eq(candidateProject.userId, userId))
        // Ongoing first, then the most recent: the usual CV order.
        .orderBy(
          sql`${candidateProject.endMonth} desc nulls first`,
          sql`${candidateProject.startMonth} desc nulls last`,
          asc(candidateProject.id),
        )
        // Bounded: a user can never hold more than the limit.
        .limit(PROJECT_LIMITS.maxEntries);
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
        if (count >= PROJECT_LIMITS.maxEntries) {
          return { ok: false, reason: "limit_reached" } as const;
        }
        const [row] = await tx
          .insert(candidateProject)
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
          .update(candidateProject)
          .set({ ...toColumns(data), updatedAt: sql`now()` })
          // The owner is part of the WHERE clause: someone else's id matches nothing.
          .where(and(eq(candidateProject.id, id), eq(candidateProject.userId, userId)))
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
          .delete(candidateProject)
          .where(and(eq(candidateProject.id, id), eq(candidateProject.userId, userId)))
          .returning({ id: candidateProject.id });
        if (rows.length) await bumpRevision(tx, userId);
        return rows.length > 0;
      });
    },
  });
}
