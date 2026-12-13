import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AiGateway, AiResult } from "@/lib/ai/types";
import { createAuditRepository } from "@/lib/audit";
import { createLogger } from "@/lib/log";
import { auditEvent } from "@/lib/schema";
import { createLocalStorage } from "@/lib/storage/local";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import { createCvProcessor } from "./application/process-document";
import { createCvRecovery } from "./application/recover";
import { createCvReviewService } from "./application/review-service";
import { createCvUploadService } from "./application/upload-service";
import { SAMPLE_CV_LINES, makeDocx, makePdf } from "./fixtures.testkit";
import { parseCvFile } from "./parsing/parse";
import { createCvDocumentRepository } from "./repository";
import { cvDocument } from "./schema";

let db: TestDatabase;
let close: () => Promise<void>;
let dir: string;
let alice: { id: string };
let bob: { id: string };
const silent = createLogger(() => {});

/** Answers with what the sample CV contains, plus one invented skill grounding must drop. */
const gateway: AiGateway = {
  async generateStructured<T>() {
    return {
      ok: true,
      data: {
        headline: "Senior Backend Engineer",
        summary: "Backend engineer who builds reliable payment APIs.",
        location: null,
        skills: ["TypeScript", "PostgreSQL", "Haskell"],
        experience: [
          {
            title: "Senior Backend Engineer",
            organisation: "Acme Payments",
            start: "2021-03",
            end: "present",
            description: "Built the settlement service in TypeScript.",
          },
        ],
        education: [],
        projects: [{ name: "Ledger CLI", description: null }],
      },
      meta: { provider: "ollama", model: "test-model", latencyMs: 1 },
    } as AiResult<T>;
  },
};

function services() {
  const repository = createCvDocumentRepository(db);
  const storage = createLocalStorage(dir);
  const audit = createAuditRepository(db);
  const sent: unknown[] = [];
  return {
    repository,
    storage,
    sent,
    upload: createCvUploadService({
      repository,
      storage,
      queue: { enqueue: async (payload) => void sent.push(payload) },
      logger: silent,
    }),
    processor: createCvProcessor({
      repository,
      storage,
      scanner: { name: "none", scan: async () => "clean" },
      // The real parsers, against real files.
      parse: (kind, bytes) => parseCvFile(kind, bytes, { maxPages: 10, maxChars: 20_000 }),
      getGateway: () => gateway,
      reclaimAfterMs: 60_000,
      logger: silent,
    }),
    review: createCvReviewService({ repository, storage, audit }),
    recovery: (now: () => Date) =>
      createCvRecovery({
        repository,
        queue: { enqueue: async () => {} },
        storage,
        audit,
        staleAfterMs: 60_000,
        now,
        logger: silent,
      }),
  };
}

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  dir = await mkdtemp(join(tmpdir(), "jobpilot-cv-"));
  alice = await createTestUser(db, "cv-alice");
  bob = await createTestUser(db, "cv-bob");
});

afterAll(async () => {
  for (const user of [alice, bob]) await db.execute(sql`delete from "user" where id = ${user.id}`);
  await rm(dir, { recursive: true, force: true });
  await close();
});

describe("CV import against PostgreSQL, the real parsers and local storage", () => {
  it("runs a PDF from upload to grounded suggestions, and only the owner sees them", async () => {
    const t = services();
    const uploaded = await t.upload.uploadMyCv(alice, {
      fileName: "cv.pdf",
      declaredType: "application/pdf",
      bytes: makePdf([SAMPLE_CV_LINES]),
      consent: true,
    });
    if (!uploaded.ok) throw new Error(uploaded.reason);
    expect(t.sent).toEqual([{ documentId: uploaded.document.id, userId: alice.id }]);

    expect(await t.processor.process(t.sent[0])).toEqual({ kind: "completed" });
    expect(await t.review.getMyCvSuggestions(bob, uploaded.document.id)).toBeNull();
    expect(
      await t.processor.process({ documentId: uploaded.document.id, userId: bob.id }),
    ).toMatchObject({
      reason: "not_found",
    });

    const mine = await t.review.getMyCvSuggestions(alice, uploaded.document.id);
    expect(mine?.proposal).toMatchObject({
      headline: "Senior Backend Engineer",
      skills: ["TypeScript", "PostgreSQL"],
      experience: [{ organisation: "Acme Payments", startMonth: "2021-03", endMonth: null }],
      projects: [{ name: "Ledger CLI" }],
      dropped: 1,
    });
    expect((await t.review.listMyCvDocuments(bob)).map((d) => d.id)).not.toContain(
      uploaded.document.id,
    );
  });

  it("reads a DOCX the same way", async () => {
    const t = services();
    const uploaded = await t.upload.uploadMyCv(alice, {
      fileName: "cv.docx",
      declaredType: "",
      bytes: makeDocx(SAMPLE_CV_LINES),
      consent: true,
    });
    if (!uploaded.ok) throw new Error(uploaded.reason);
    expect(
      await t.processor.process({ documentId: uploaded.document.id, userId: alice.id }),
    ).toEqual({
      kind: "completed",
    });
  });

  it("enforces the per-user limit under a lock, and another user's limit is separate", async () => {
    const t = services();
    const results = await Promise.all(
      Array.from({ length: 3 }, () =>
        t.upload.uploadMyCv(alice, {
          fileName: "cv.pdf",
          declaredType: "application/pdf",
          bytes: makePdf([["CV"]]),
          consent: true,
        }),
      ),
    );
    // Alice already stores 2 from the tests above: exactly one more fits.
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "too_many_stored")).toHaveLength(2);
    const bobs = await t.upload.uploadMyCv(bob, {
      fileName: "cv.pdf",
      declaredType: "application/pdf",
      bytes: makePdf([["CV"]]),
      consent: true,
    });
    expect(bobs.ok).toBe(true);
  });

  it("deletes file and row for the owner only, and audits upload, ready and delete", async () => {
    const t = services();
    const [document] = await t.review.listMyCvDocuments(bob);
    expect(await t.review.deleteMyCv(alice, document.id)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await t.review.deleteMyCv(bob, document.id)).toEqual({ ok: true });
    expect(await db.select().from(cvDocument).where(eq(cvDocument.userId, bob.id))).toEqual([]);
    expect(await t.storage.get(`cv/${bob.id}/${document.id}`, 10_000_000)).toBeNull();
    const events = await db
      .select({ event: auditEvent.event })
      .from(auditEvent)
      .where(eq(auditEvent.userId, bob.id));
    expect(events.map((e) => e.event).sort()).toEqual(["cv.deleted", "cv.uploaded"]);
  });

  it("purges file, text and suggestions after the retention period", async () => {
    const t = services();
    const before = await t.review.listMyCvDocuments(alice);
    const ready = before.find((d) => d.status === "ready");
    if (!ready) throw new Error("no ready document");
    // A claim that added nothing is released under the real constraints, then claimed again.
    expect(await t.review.markMyCvReviewed(alice, ready.id, "applied")).toBe(true);
    expect(await t.review.markMyCvReviewed(alice, ready.id, "applied")).toBe(false);
    await t.review.settleMyCvApply(alice, ready.id, 0);
    expect(await t.review.getMyCvSuggestions(alice, ready.id)).not.toBeNull();
    expect(await t.review.markMyCvReviewed(alice, ready.id, "applied")).toBe(true);
    await t.review.settleMyCvApply(alice, ready.id, 1);
    const applied = await db
      .select({ event: auditEvent.event })
      .from(auditEvent)
      .where(and(eq(auditEvent.userId, alice.id), eq(auditEvent.subjectId, ready.id)));
    expect(applied.filter((e) => e.event === "cv.applied")).toHaveLength(1);
    // Nothing is due yet.
    expect((await t.recovery(() => new Date()).recover()).purged).toBe(0);
    const result = await t.recovery(() => new Date(Date.now() + 31 * 86_400_000)).recover();
    expect(result.purged).toBeGreaterThanOrEqual(1);
    const [row] = await db.select().from(cvDocument).where(eq(cvDocument.id, ready.id));
    expect(row).toBeUndefined();
    expect(await t.storage.get(`cv/${alice.id}/${ready.id}`, 10_000_000)).toBeNull();
  });

  it("refuses rows that break the constraints", async () => {
    await expect(
      db.insert(cvDocument).values({
        id: randomUUID(),
        userId: alice.id,
        fileKind: "exe",
        displayName: "x",
        sizeBytes: 1,
        consentedAt: new Date(),
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(cvDocument).values({
        id: randomUUID(),
        userId: alice.id,
        fileKind: "pdf",
        displayName: "x",
        sizeBytes: 1,
        storageKey: "../../etc/passwd",
        consentedAt: new Date(),
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(auditEvent).values({ userId: alice.id, event: "cv.read_by_admin" }),
    ).rejects.toThrow();
  });
});
