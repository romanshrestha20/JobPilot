import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  candidateEducation,
  candidateExperience,
  candidateExperienceSkill,
  candidateProfile,
  candidateProject,
  candidateSkill,
} from "@/features/candidate-profile/schema";
import {
  onboardingMessage,
  onboardingSession,
  onboardingTurn,
} from "@/features/candidate-onboarding/schema";
import { jobAnalysis } from "@/features/job-analysis/schema";
import { jobDraft } from "@/features/job-drafts/schema";
import { jobPosting } from "@/features/job-intake/schema";
import { user as userTable } from "@/lib/schema";
import { connectTestDatabase } from "@/test/integration-db";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** All E2E users use this pattern so teardown can remove exactly them. */
export const E2E_EMAIL_PATTERN = "e2e-%@example.invalid";

export interface TestUser {
  name: string;
  email: string;
  password: string;
}

export function newTestUser(): TestUser {
  return {
    name: "E2E User",
    email: `e2e-${randomUUID()}@example.invalid`,
    password: `pw-${randomBytes(12).toString("hex")}`,
  };
}

/** A random address from the RFC 2544 benchmark range, so each test has its own rate-limit bucket. */
export function randomClientIp(): string {
  const [a, b, c] = randomBytes(3);
  return `198.18.${(a % 254) + 1}.${((b + c) % 254) + 1}`;
}

/**
 * Creates an account through the real HTTP API with a cookie jar of its own, so the
 * browser under test stays signed out.
 */
export async function createAccount(request: APIRequestContext, user: TestUser, origin: string) {
  const res = await request.post("/api/auth/sign-up/email", {
    data: user,
    headers: { origin },
  });
  if (!res.ok()) throw new Error(`Test account setup failed with HTTP ${res.status()}`);
}

/** Signs in through the API on the page's own context, so the browser holds the session cookie. */
export async function signInViaApi(page: Page, user: TestUser, origin: string) {
  const res = await page.request.post("/api/auth/sign-in/email", {
    data: { email: user.email, password: user.password },
    headers: { origin },
  });
  expect(res.ok()).toBe(true);
}

/** Seeds an active AI session with a fresh pending turn that is intentionally not queued. */
export async function seedPendingOnboardingTurn(email: string): Promise<string> {
  const { db, close } = await connectTestDatabase();
  try {
    const [owner] = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, email));
    if (!owner) throw new Error("seedPendingOnboardingTurn: test user not found");
    const [session] = await db
      .insert(onboardingSession)
      .values({ userId: owner.id, method: "ai", currentSection: "review" })
      .returning({ id: onboardingSession.id });
    const [message] = await db
      .insert(onboardingMessage)
      .values({
        sessionId: session.id,
        userId: owner.id,
        role: "user",
        sequence: 1,
        content: "Synthetic pending onboarding turn.",
      })
      .returning({ id: onboardingMessage.id });
    await db.insert(onboardingTurn).values({
      sessionId: session.id,
      userId: owner.id,
      userMessageId: message.id,
      status: "pending",
    });
    return session.id;
  } finally {
    await close();
  }
}

export interface SeedJob {
  title: string;
  status?: string;
  /** Minutes before now, so list order is deterministic (smaller = newer). */
  minutesAgo?: number;
}

/**
 * Inserts jobs straight into the guarded test database for a registered test user, so list,
 * filter and pagination tests do not have to create dozens of jobs through the form.
 */
export async function seedJobs(email: string, jobs: SeedJob[]) {
  const { db, close } = await connectTestDatabase();
  try {
    const [owner] = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, email));
    if (!owner) throw new Error("seedJobs: test user not found");
    const now = Date.now();
    await db.insert(jobPosting).values(
      jobs.map((job, index) => ({
        userId: owner.id,
        title: job.title,
        company: "Seed Co",
        description: "Seeded job.",
        status: job.status ?? "saved",
        createdAt: new Date(now - (job.minutesAgo ?? index) * 60_000),
      })),
    );
  } finally {
    await close();
  }
}

/** Reads a job's stored status straight from the test database (null when it does not exist). */
export async function storedJobStatus(jobId: string): Promise<string | null> {
  const { db, close } = await connectTestDatabase();
  try {
    const [row] = await db
      .select({ status: jobPosting.status })
      .from(jobPosting)
      .where(eq(jobPosting.id, jobId));
    return row?.status ?? null;
  } finally {
    await close();
  }
}

/** Inserts `count` skills ("<prefix> 1" …) straight into the guarded test database. */
export async function seedSkills(email: string, count: number, prefix = "Seed Skill") {
  const { db, close } = await connectTestDatabase();
  try {
    const [owner] = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, email));
    if (!owner) throw new Error("seedSkills: test user not found");
    await db.insert(candidateSkill).values(
      Array.from({ length: count }, (_, index) => ({
        userId: owner.id,
        skillKey: `${prefix.toLowerCase()} ${index + 1}`,
        displayName: `${prefix} ${index + 1}`,
      })),
    );
  } finally {
    await close();
  }
}

/** Reads a user's stored skills straight from the test database. */
export async function storedSkills(email: string) {
  const { db, close } = await connectTestDatabase();
  try {
    return await db
      .select({
        skillKey: candidateSkill.skillKey,
        displayName: candidateSkill.displayName,
        level: candidateSkill.level,
        yearsOfExperience: candidateSkill.yearsOfExperience,
        evidence: candidateSkill.evidence,
      })
      .from(candidateSkill)
      .innerJoin(userTable, eq(candidateSkill.userId, userTable.id))
      .where(eq(userTable.email, email));
  } finally {
    await close();
  }
}

/**
 * Inserts one analysis run in a state the demo worker cannot produce on demand (running, or
 * failed with a given code) for the user's job, into the guarded test database.
 */
export async function seedAnalysis(
  jobId: string,
  run:
    | { status: "processing"; attempts: number }
    | { status: "failed"; failureCode: string; attempts?: number },
) {
  const { db, close } = await connectTestDatabase();
  try {
    const [job] = await db
      .select({ userId: jobPosting.userId })
      .from(jobPosting)
      .where(eq(jobPosting.id, jobId));
    if (!job) throw new Error("seedAnalysis: job not found");
    await db.insert(jobAnalysis).values({
      userId: job.userId,
      jobId,
      status: run.status,
      attempts: run.attempts ?? 1,
      failureCode: run.status === "failed" ? run.failureCode : null,
      startedAt: run.status === "processing" ? new Date() : null,
    });
  } finally {
    await close();
  }
}

/**
 * Gives a test user a profile and two skills with evidence, straight in the guarded test
 * database. The location and work modes are never sent to a model; tests look for them to prove it.
 */
export async function seedDraftProfile(email: string, extras: { location: string; tag: string }) {
  const { db, close } = await connectTestDatabase();
  try {
    const [owner] = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, email));
    if (!owner) throw new Error("seedDraftProfile: test user not found");
    await db.insert(candidateProfile).values({
      userId: owner.id,
      // The tag makes this user's model requests recognisable among parallel tests.
      headline: `Backend engineer ${extras.tag}`,
      summary: "Backend engineer who builds reliable APIs and services.",
      location: extras.location,
      yearsOfExperience: 6,
      languages: ["English"],
      workModes: ["remote", "hybrid"],
    });
    await db.insert(candidateSkill).values([
      {
        userId: owner.id,
        skillKey: "typescript",
        displayName: "TypeScript",
        level: "advanced",
        yearsOfExperience: 5,
        evidence: "Built REST APIs in TypeScript for a payments service.",
      },
      {
        userId: owner.id,
        skillKey: "postgresql",
        displayName: "PostgreSQL",
        level: "intermediate",
        yearsOfExperience: 3,
        evidence: "Designed PostgreSQL schemas and tuned slow queries.",
      },
    ]);
  } finally {
    await close();
  }
}

/**
 * Adds an internship (linked to the user's TypeScript skill), a project and an education entry,
 * straight in the guarded test database. The project's description and link and the education are
 * marked with `canary`: they must never reach a model.
 */
export async function seedDraftEntries(email: string, canary: string) {
  const { db, close } = await connectTestDatabase();
  try {
    const [owner] = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, email));
    if (!owner) throw new Error("seedDraftEntries: test user not found");
    const [typescript] = await db
      .select({ id: candidateSkill.id })
      .from(candidateSkill)
      .where(eq(candidateSkill.userId, owner.id));
    const [role] = await db
      .insert(candidateExperience)
      .values({
        userId: owner.id,
        kind: "internship",
        title: "Developer intern",
        organisation: "Brightwave Oy",
        startMonth: "2023-05-01",
        endMonth: "2023-08-01",
        description: "Wrote the export job for the booking site.",
      })
      .returning({ id: candidateExperience.id });
    if (typescript) {
      await db
        .insert(candidateExperienceSkill)
        .values({ experienceId: role.id, skillId: typescript.id, userId: owner.id });
    }
    await db.insert(candidateProject).values({
      userId: owner.id,
      name: "Route planner",
      contribution: "Wrote the routing service.",
      description: `Project description ${canary}`,
      url: `https://example.com/${canary}`,
    });
    await db.insert(candidateEducation).values({
      userId: owner.id,
      institution: `School ${canary}`,
      description: `Education ${canary}`,
    });
  } finally {
    await close();
  }
}

/** Adds one skill to a test user, straight in the guarded test database. */
export async function addSkill(email: string, name: string) {
  const { db, close } = await connectTestDatabase();
  try {
    const [owner] = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, email));
    if (!owner) throw new Error("addSkill: test user not found");
    await db
      .insert(candidateSkill)
      .values({ userId: owner.id, skillKey: name.toLowerCase(), displayName: name });
  } finally {
    await close();
  }
}

/** Inserts a failed draft run, which the fake model cannot produce on demand. */
export async function seedFailedDraft(jobId: string, kind: string, failureCode: string) {
  const { db, close } = await connectTestDatabase();
  try {
    const [job] = await db
      .select({ userId: jobPosting.userId })
      .from(jobPosting)
      .where(eq(jobPosting.id, jobId));
    if (!job) throw new Error("seedFailedDraft: job not found");
    await db.insert(jobDraft).values({
      userId: job.userId,
      jobId,
      kind,
      status: "failed",
      failureCode,
      attempts: 1,
    });
  } finally {
    await close();
  }
}
