import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertSafeTestDatabaseUrl } from "@/test/database-guard";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import { createEntryService } from "./entries";
import { createEducationRepository, toEducationDto } from "./education/repository";
import { EDUCATION_LIMITS, educationInputSchema } from "./education/validation";
import { createExperienceRepository, toExperienceDto } from "./experience/repository";
import { experienceInputSchema } from "./experience/validation";
import { createProjectRepository, toProjectDto } from "./projects/repository";
import { projectInputSchema } from "./projects/validation";
import { createCandidateDraftReader } from "./reader";
import {
  candidateEducation,
  candidateExperience,
  candidateExperienceSkill,
  candidateProject,
} from "./schema";
import { createProfileRepository } from "./repository";
import { createSkillRepository } from "./skills/repository";
import { toSkillWrite } from "./skills/validation";

type Db = Parameters<typeof createExperienceRepository>[0];

const services = (db: Db) => ({
  experience: createEntryService({
    schema: experienceInputSchema,
    repository: createExperienceRepository(db),
    toDto: toExperienceDto,
  }),
  education: createEntryService({
    schema: educationInputSchema,
    repository: createEducationRepository(db),
    toDto: toEducationDto,
  }),
  projects: createEntryService({
    schema: projectInputSchema,
    repository: createProjectRepository(db),
    toDto: toProjectDto,
  }),
});

let db: TestDatabase;
let close: () => Promise<void>;
let svc: ReturnType<typeof services>;
// `connectTestDatabase` uses one connection, which would serialise "simultaneous" requests.
let race: ReturnType<typeof services>;
let closeRacePool: () => Promise<void>;
let alice: { id: string };
let bob: { id: string };
const createdUsers: string[] = [];

const job = (title: string, startMonth: string, endMonth = "") => ({
  kind: "job",
  title,
  organisation: "Acme Oy",
  startMonth,
  endMonth,
  description: "",
});
const school = (institution: string) => ({
  institution,
  qualification: "",
  fieldOfStudy: "",
  startMonth: "",
  endMonth: "",
  description: "",
});
const project = (name: string, extra: Record<string, string> = {}) => ({
  name,
  contribution: "",
  description: "",
  url: "",
  startMonth: "",
  endMonth: "",
  ...extra,
});

async function newUser(label: string) {
  const created = await createTestUser(db, label);
  createdUsers.push(created.id);
  return created;
}

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  svc = services(db);
  const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [process.env.DATABASE_URL]);
  const racePool = postgres(url, { max: 12, onnotice: () => {} });
  race = services(drizzle(racePool));
  closeRacePool = () => racePool.end();
  alice = await newUser("entries-alice");
  bob = await newUser("entries-bob");
});

afterAll(async () => {
  // Deleting users cascades to their entries.
  for (const id of createdUsers) await db.execute(sql`delete from "user" where id = ${id}`);
  await closeRacePool();
  await close();
});

describe("experience (real PostgreSQL)", () => {
  it("stores months as the first day and lists ongoing roles first, then the most recent", async () => {
    const user = await newUser("experience-order");
    await svc.experience.add(user, job("Old", "2019-01", "2020-06"));
    await svc.experience.add(user, job("Recent", "2021-03", "2023-12"));
    const current = await svc.experience.add(user, job("Current", "2024-01"));

    const rows = await db
      .select({ start: candidateExperience.startMonth, end: candidateExperience.endMonth })
      .from(candidateExperience)
      .where(eq(candidateExperience.userId, user.id));
    expect(rows).toContainEqual({ start: "2024-01-01", end: null });

    const list = await svc.experience.list(user);
    expect(list.map((entry) => entry.title)).toEqual(["Current", "Recent", "Old"]);
    expect(current.ok && current.entry).toMatchObject({ startMonth: "2024-01", endMonth: null });
    expect(list[0]).not.toHaveProperty("userId");
  });

  it("edits and removes only the owner's entry", async () => {
    const added = await svc.experience.add(alice, job("Developer", "2022-01"));
    if (!added.ok) throw new Error("setup failed");
    const entryId = added.entry.id;

    await expect(svc.experience.update(bob, entryId, job("Hijacked", "2022-01"))).resolves.toEqual({
      ok: false,
      reason: "not_found",
    });
    await expect(svc.experience.remove(bob, entryId)).resolves.toBe(false);
    await expect(svc.experience.list(bob)).resolves.toEqual([]);

    const updated = await svc.experience.update(
      alice,
      entryId,
      job("Senior", "2022-01", "2024-02"),
    );
    expect(updated).toMatchObject({ ok: true, entry: { title: "Senior", endMonth: "2024-02" } });
    await expect(svc.experience.remove(alice, entryId)).resolves.toBe(true);
    await expect(svc.experience.remove(alice, entryId)).resolves.toBe(false);
  });
});

describe("education and projects (real PostgreSQL)", () => {
  it("keeps optional months empty and the project's link, contribution and description apart", async () => {
    const edu = await svc.education.add(alice, school("Aalto University"));
    expect(edu).toMatchObject({ ok: true, entry: { startMonth: null, qualification: null } });

    const added = await svc.projects.add(
      alice,
      project("Route planner", {
        contribution: "Wrote the routing API.",
        description: "A bike route planner.",
        url: "https://github.com/alice/route-planner",
        startMonth: "2023-09",
      }),
    );
    expect(added).toMatchObject({
      ok: true,
      entry: {
        contribution: "Wrote the routing API.",
        description: "A bike route planner.",
        url: "https://github.com/alice/route-planner",
        startMonth: "2023-09",
        endMonth: null,
      },
    });
    if (!added.ok) return;
    await expect(svc.projects.update(bob, added.entry.id, project("Taken"))).resolves.toEqual({
      ok: false,
      reason: "not_found",
    });
    await expect(svc.projects.list(bob)).resolves.toEqual([]);
    await expect(svc.education.list(bob)).resolves.toEqual([]);
  });
});

describe("limits", () => {
  it("holds the cap when many requests arrive at once", async () => {
    const user = await newUser("education-race");
    const results = await Promise.all(
      Array.from({ length: EDUCATION_LIMITS.maxEntries + 5 }, (_, index) =>
        race.education.add(user, school(`School ${index}`)),
      ),
    );

    expect(results.filter((result) => result.ok)).toHaveLength(EDUCATION_LIMITS.maxEntries);
    expect(results.every((result) => result.ok || result.reason === "limit_reached")).toBe(true);
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(candidateEducation)
      .where(eq(candidateEducation.userId, user.id));
    expect(count).toBe(EDUCATION_LIMITS.maxEntries);
    // Another user is not affected by this user's cap.
    await expect(svc.education.add(bob, school("Elsewhere"))).resolves.toMatchObject({ ok: true });
  });
});

describe("database constraints (the last line of defence)", () => {
  const rejects = async (insert: () => Promise<unknown>) => {
    await expect(insert()).rejects.toThrow();
  };
  const base = () => ({ userId: alice.id, kind: "job", title: "T", organisation: "O" });

  it("rejects a month that is not the first day, outside the range or ending before it starts", async () => {
    await rejects(() =>
      db.insert(candidateExperience).values({ ...base(), startMonth: "2024-05-15" }),
    );
    await rejects(() =>
      db.insert(candidateExperience).values({ ...base(), startMonth: "1949-12-01" }),
    );
    await rejects(() =>
      db
        .insert(candidateExperience)
        .values({ ...base(), startMonth: "2024-05-01", endMonth: "2024-04-01" }),
    );
  });

  it("rejects an unknown kind, untrimmed or empty text and a non-http link", async () => {
    await rejects(() =>
      db
        .insert(candidateExperience)
        .values({ ...base(), kind: "freelance", startMonth: "2024-05-01" }),
    );
    await rejects(() =>
      db.insert(candidateExperience).values({ ...base(), title: " T", startMonth: "2024-05-01" }),
    );
    await rejects(() =>
      db
        .insert(candidateEducation)
        .values({ userId: alice.id, institution: "A", description: "  " }),
    );
    await rejects(() =>
      db
        .insert(candidateProject)
        .values({ userId: alice.id, name: "P", url: "javascript:alert(1)" }),
    );
  });

  it("removes every entry with its user", async () => {
    const user = await newUser("entries-cascade");
    await svc.experience.add(user, job("Role", "2024-01"));
    await svc.education.add(user, school("School"));
    await svc.projects.add(user, project("Project"));

    await db.execute(sql`delete from "user" where id = ${user.id}`);

    for (const table of [candidateExperience, candidateEducation, candidateProject]) {
      const rows = await db.select().from(table).where(eq(table.userId, user.id));
      expect(rows).toEqual([]);
    }
  });
});

describe("skill links (real PostgreSQL)", () => {
  async function addSkill(user: { id: string }, name: string) {
    const created = await createSkillRepository(db).create(
      user.id,
      toSkillWrite({ name, level: null, yearsOfExperience: null, evidence: null }),
    );
    if (!created.ok) throw new Error("setup failed");
    return created.skill.id;
  }

  it("links only the owner's skills, replaces links on edit and lists them by name", async () => {
    const user = await newUser("links-owner");
    const ts = await addSkill(user, "TypeScript");
    const go = await addSkill(user, "Go");
    const foreign = await addSkill(bob, `Bob only ${Date.now()}`);

    const added = await svc.projects.add(
      user,
      project("Route planner", { skillIds: [ts, foreign, go].join(",") }),
    );
    if (!added.ok) throw new Error("setup failed");
    // Bob's skill id is dropped silently: nothing tells the caller it exists.
    expect(added.entry.skills.map((s) => s.name)).toEqual(["Go", "TypeScript"]);

    const edited = await svc.projects.update(
      user,
      added.entry.id,
      project("Route planner", { skillIds: go }),
    );
    expect(edited.ok && edited.entry.skills).toEqual([{ id: go, name: "Go" }]);
    const listed = await svc.projects.list(user);
    expect(listed[0].skills).toEqual([{ id: go, name: "Go" }]);
  });

  it("removes a link with its skill, and the database refuses a link across users", async () => {
    const user = await newUser("links-cascade");
    const docker = await addSkill(user, "Docker");
    const added = await svc.experience.add(user, { ...job("Ops", "2022-01"), skillIds: docker });
    if (!added.ok) throw new Error("setup failed");
    expect(added.entry.skills).toHaveLength(1);

    const foreign = await addSkill(bob, `Bob link ${Date.now()}`);
    await expect(
      db.insert(candidateExperienceSkill).values({
        experienceId: added.entry.id,
        skillId: foreign,
        userId: user.id,
      }),
    ).rejects.toThrow();

    await createSkillRepository(db).delete(user.id, docker);
    const [entry] = await svc.experience.list(user);
    expect(entry.skills).toEqual([]);
  });
});

describe("privacy: what drafts can read (ADR 0008 phase 1b)", () => {
  it("reads roles and project contributions, never a project's description or link, or education", async () => {
    const user = await newUser("entries-draft");
    await createProfileRepository(db).upsertForUser(user.id, {
      headline: "Developer",
      summary: "Builds services.",
      location: "Helsinki",
      yearsOfExperience: 2,
      languages: ["English"],
      workModes: ["remote"],
    });
    const skills = createSkillRepository(db);
    const go = await skills.create(
      user.id,
      toSkillWrite({ name: "Go", level: null, yearsOfExperience: null, evidence: "A CLI" }),
    );
    if (!go.ok) throw new Error("setup failed");

    await svc.experience.add(user, {
      ...job("Intern", "2024-01", "2024-06"),
      kind: "internship",
      description: "Wrote the export job.",
      skillIds: go.skill.id,
    });
    await svc.education.add(user, {
      ...school("EDUCATION-CANARY school"),
      description: "EDUCATION-CANARY",
    });
    await svc.projects.add(
      user,
      project("Route planner", {
        contribution: "Wrote the routing service.",
        description: "DESCRIPTION-CANARY",
        url: "https://example.com/URL-CANARY",
      }),
    );
    // Another user's entries never appear.
    await svc.projects.add(bob, project("BOB-CANARY project", { contribution: "BOB-CANARY" }));

    const read = await createCandidateDraftReader(db).read(user.id);
    expect(read.experience).toEqual([
      {
        kind: "internship",
        title: "Intern",
        organisation: "Acme Oy",
        startMonth: "2024-01",
        endMonth: "2024-06",
        description: "Wrote the export job.",
        skills: ["Go"],
      },
    ]);
    expect(read.projects).toEqual([
      {
        name: "Route planner",
        startMonth: null,
        endMonth: null,
        contribution: "Wrote the routing service.",
        skills: [],
      },
    ]);
    expect(JSON.stringify(read)).not.toMatch(/CANARY|Helsinki|remote/);
  });
});
