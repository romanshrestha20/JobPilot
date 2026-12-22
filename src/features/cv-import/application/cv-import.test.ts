import { describe, expect, it, vi } from "vitest";
import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import type { AiGateway, AiResult } from "@/lib/ai/types";
import { createLogger } from "@/lib/log";
import { ScanUnavailableError, type MalwareScanner } from "@/lib/malware-scan";
import { StorageError } from "@/lib/storage/types";
import { SAMPLE_CV_LINES, makeDocx, makePdf } from "../fixtures.testkit";
import { createMemoryCvRepository, createMemoryStorage } from "../memory-repository.testkit";
import type { ExtractionOutput } from "../domain/proposal";
import { createCvProcessor } from "./process-document";
import { createCvRecovery } from "./recover";
import { createCvReviewService } from "./review-service";
import { createCvUploadService } from "./upload-service";

const USER = { id: "user_a" };
const OTHER = { id: "user_b" };
const CV_TEXT = SAMPLE_CV_LINES.join("\n");
const MARKER = "CANARY-CV-TEXT-91c2";

function silentLogger() {
  const lines: string[] = [];
  return { logger: createLogger((_, line) => lines.push(line)), lines };
}

const goodAnswer: ExtractionOutput = {
  headline: "Senior Backend Engineer",
  summary: null,
  location: null,
  skills: ["TypeScript", "Rust"],
  experience: [
    {
      title: "Senior Backend Engineer",
      organisation: "Acme Payments",
      start: "2021-03",
      end: "present",
      description: null,
    },
  ],
  education: [],
  projects: [],
};

function stubGateway(
  answer: Partial<AiResult<unknown>> & { ok: boolean },
): AiGateway & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  return {
    calls,
    async generateStructured<T>(request: { system: string; user: string }) {
      calls.push({ system: request.system, user: request.user });
      return {
        meta: { provider: "ollama", model: "qwen2.5:7b-instruct", latencyMs: 5 },
        ...answer,
      } as AiResult<T>;
    },
  };
}

function setup(
  options: {
    scanner?: MalwareScanner;
    gateway?: AiGateway | (() => AiGateway);
    parse?: (
      kind: "pdf" | "docx",
      bytes: Uint8Array,
    ) => Promise<
      Awaited<ReturnType<NonNullable<Parameters<typeof createCvProcessor>[0]["parse"]>>>
    >;
  } = {},
) {
  const { repository, rows, audit } = createMemoryCvRepository();
  const memory = createMemoryStorage();
  const queue = { enqueue: vi.fn(async () => {}) };
  const { logger, lines } = silentLogger();
  let id = 0;
  const upload = createCvUploadService({
    repository,
    storage: memory.storage,
    queue,
    logger,
    newId: () => `00000000-0000-4000-8000-00000000000${++id}`,
  });
  const gateway = options.gateway ?? stubGateway({ ok: true, data: goodAnswer });
  const processor = createCvProcessor({
    repository,
    storage: memory.storage,
    scanner: options.scanner ?? { name: "none", scan: async () => "clean" },
    parse:
      options.parse ?? (async (kind) => ({ ok: true, text: kind === "pdf" ? CV_TEXT : CV_TEXT })),
    getGateway: typeof gateway === "function" ? gateway : () => gateway,
    reclaimAfterMs: 60_000,
    logger,
  });
  const review = createCvReviewService({
    repository,
    storage: memory.storage,
    audit: {
      record: async (userId, event, details) =>
        void audit.push({ userId, event, subjectId: details?.subjectId, at: new Date() }),
    },
  });
  return { repository, rows, audit, memory, queue, upload, processor, review, lines, gateway };
}

const pdfUpload = {
  fileName: "cv.pdf",
  declaredType: "application/pdf",
  bytes: makePdf([["CV"]]),
  consent: true,
};

describe("uploadMyCv", () => {
  it("stores the file under a generated key, records consent and queues ids only", async () => {
    const t = setup();
    const result = await t.upload.uploadMyCv(USER, { ...pdfUpload, fileName: "../My CV.pdf" });

    expect(result).toMatchObject({
      ok: true,
      document: { displayName: "My CV.pdf", status: "pending" },
    });
    const [row] = t.rows;
    expect(row.storageKey).toBe(`cv/user_a/${row.id}`);
    expect(row.consentedAt).toBeInstanceOf(Date);
    expect([...t.memory.objects.keys()]).toEqual([row.storageKey]);
    expect(t.queue.enqueue).toHaveBeenCalledWith({ documentId: row.id, userId: "user_a" });
    expect(t.audit.map((a) => a.event)).toEqual(["cv.uploaded"]);
  });

  it("refuses without consent, without storage, and for files that fail the gate", async () => {
    const t = setup();
    expect(await t.upload.uploadMyCv(USER, { ...pdfUpload, consent: false })).toEqual({
      ok: false,
      reason: "consent_required",
    });
    const off = createCvUploadService({ repository: t.repository, storage: null, queue: t.queue });
    expect(await off.uploadMyCv(USER, pdfUpload)).toEqual({ ok: false, reason: "not_configured" });
    expect(
      await t.upload.uploadMyCv(USER, {
        ...pdfUpload,
        fileName: "cv.docx",
        bytes: makePdf([["x"]]),
      }),
    ).toEqual({ ok: false, reason: "unsupported_file" });
    expect(t.rows).toHaveLength(0);
    expect(t.memory.objects.size).toBe(0);
  });

  it("allows repeated uploads while retaining per-user ownership", async () => {
    const t = setup();
    for (let i = 0; i < 5; i += 1)
      expect((await t.upload.uploadMyCv(USER, pdfUpload)).ok).toBe(true);
    expect((await t.upload.uploadMyCv(OTHER, pdfUpload)).ok).toBe(true);
    expect(t.rows.filter((row) => row.userId === USER.id)).toHaveLength(5);
  });

  it("rolls back the document and file when storing or queueing fails", async () => {
    const t = setup();
    t.memory.state.failPut = true;
    expect(await t.upload.uploadMyCv(USER, pdfUpload)).toEqual({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(t.rows).toHaveLength(0);

    t.memory.state.failPut = false;
    t.queue.enqueue.mockRejectedValueOnce(new Error("queue down"));
    expect(await t.upload.uploadMyCv(USER, pdfUpload)).toEqual({
      ok: false,
      reason: "enqueue_failed",
    });
    expect(t.rows).toHaveLength(0);
    expect(t.memory.objects.size).toBe(0);
  });

  it("does not count terminal rows whose stored file has already been removed", async () => {
    const t = setup();
    t.memory.state.failPut = true;
    expect((await t.upload.uploadMyCv(USER, pdfUpload)).ok).toBe(false);
    t.memory.state.failPut = false;
    expect((await t.upload.uploadMyCv(USER, pdfUpload)).ok).toBe(true);
  });

  it("removes a provider-rejected upload even when the compensating delete is rejected", async () => {
    const t = setup();
    t.memory.storage.put = async () => {
      throw new StorageError("rejected");
    };
    t.memory.storage.delete = async () => {
      throw new StorageError("rejected");
    };
    expect(await t.upload.uploadMyCv(USER, pdfUpload)).toEqual({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(t.rows).toHaveLength(0);
  });
});

describe("the CV processor", () => {
  async function uploaded(t: ReturnType<typeof setup>, user = USER) {
    const result = await t.upload.uploadMyCv(user, pdfUpload);
    if (!result.ok) throw new Error("upload failed");
    return result.document.id;
  }

  it("scans, parses, calls the local model once and stores only grounded suggestions", async () => {
    const gateway = stubGateway({ ok: true, data: goodAnswer });
    const t = setup({ gateway });
    const id = await uploaded(t);

    expect(await t.processor.process({ documentId: id, userId: USER.id })).toEqual({
      kind: "completed",
    });
    const row = t.rows[0];
    expect(row.status).toBe("ready");
    expect(row.proposal).toMatchObject({
      skills: ["TypeScript"], // "Rust" is not in the CV
      experience: [
        { title: "Senior Backend Engineer", organisation: "Acme Payments", startMonth: "2021-03" },
      ],
      dropped: 1,
    });
    expect(row.purgeAfter?.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0].user).toContain("Acme Payments");
    // Nothing about the candidate is logged.
    expect(t.lines.join("\n")).not.toMatch(/Acme|TypeScript|Senior/);
  });

  it("deletes an infected file without parsing it or calling the model", async () => {
    const gateway = stubGateway({ ok: true, data: goodAnswer });
    const parse = vi.fn();
    const t = setup({ gateway, scanner: { name: "clamav", scan: async () => "infected" } });
    const id = await uploaded(t);
    void parse;

    expect(await t.processor.process({ documentId: id, userId: USER.id })).toEqual({
      kind: "ended",
      code: "malware_detected",
    });
    expect(t.rows[0]).toMatchObject({ status: "rejected", storageKey: null, extractedText: null });
    expect(t.memory.objects.size).toBe(0);
    expect(gateway.calls).toHaveLength(0);
  });

  it("retries while the scanner is down, then fails closed", async () => {
    const t = setup({
      scanner: {
        name: "clamav",
        scan: async () => {
          throw new ScanUnavailableError();
        },
      },
    });
    const id = await uploaded(t);
    const payload = { documentId: id, userId: USER.id };
    expect(await t.processor.process(payload)).toEqual({ kind: "retry", code: "scan_unavailable" });
    expect(await t.processor.process(payload)).toEqual({ kind: "retry", code: "scan_unavailable" });
    expect(await t.processor.process(payload)).toEqual({ kind: "ended", code: "scan_unavailable" });
    expect(t.rows[0]).toMatchObject({ status: "failed", storageKey: null });
  });

  it("retries parser and gateway exceptions instead of escaping the worker", async () => {
    const parser = setup({
      parse: async () => {
        throw new Error("parser unavailable");
      },
    });
    const parserId = await uploaded(parser);
    expect(await parser.processor.process({ documentId: parserId, userId: USER.id })).toEqual({
      kind: "retry",
      code: "extraction_failed",
    });

    const gateway = setup({
      gateway: () => {
        throw new Error("provider unavailable");
      },
    });
    const gatewayId = await uploaded(gateway);
    expect(await gateway.processor.process({ documentId: gatewayId, userId: USER.id })).toEqual({
      kind: "retry",
      code: "extraction_failed",
    });
  });

  it("sends nothing when the model is not verified local", async () => {
    const t = setup({
      gateway: () => {
        throw new LocalModelRequiredError("not_loopback");
      },
    });
    const id = await uploaded(t);
    expect(await t.processor.process({ documentId: id, userId: USER.id })).toEqual({
      kind: "ended",
      code: "local_only_required",
    });
    expect(t.rows[0].extractedText).toBeNull();
  });

  it("accepts an answer from an explicitly authorized cloud provider", async () => {
    const remote: AiGateway = {
      async generateStructured<T>() {
        return {
          ok: true,
          data: goodAnswer,
          meta: { provider: "gemini", model: "x", latencyMs: 1 },
        } as AiResult<T>;
      },
    };
    const t = setup({ gateway: remote });
    const id = await uploaded(t);
    expect(await t.processor.process({ documentId: id, userId: USER.id })).toEqual({
      kind: "completed",
    });
  });

  it("ends as nothing_found when grounding keeps nothing", async () => {
    const t = setup({
      gateway: stubGateway({
        ok: true,
        data: { ...goodAnswer, headline: "Astronaut", skills: ["Rust"], experience: [] },
      }),
    });
    const id = await uploaded(t);
    expect(await t.processor.process({ documentId: id, userId: USER.id })).toEqual({
      kind: "ended",
      code: "nothing_found",
    });
  });

  it("ignores invalid payloads, other users' ids and duplicate deliveries", async () => {
    const t = setup();
    const id = await uploaded(t);
    expect(
      await t.processor.process({ documentId: id, userId: USER.id, text: MARKER }),
    ).toMatchObject({
      reason: "invalid_payload",
    });
    expect(await t.processor.process({ documentId: id, userId: OTHER.id })).toMatchObject({
      reason: "not_found",
    });
    expect(await t.processor.process({ documentId: id, userId: USER.id })).toEqual({
      kind: "completed",
    });
    expect(await t.processor.process({ documentId: id, userId: USER.id })).toMatchObject({
      reason: "not_claimable",
    });
  });
});

describe("review, deletion and retention", () => {
  async function ready(t: ReturnType<typeof setup>) {
    const result = await t.upload.uploadMyCv(USER, {
      fileName: "cv.docx",
      declaredType: "",
      bytes: makeDocx(["CV"]),
      consent: true,
    });
    if (!result.ok) throw new Error("upload failed");
    await t.processor.process({ documentId: result.document.id, userId: USER.id });
    return result.document.id;
  }

  it("shows suggestions only to the owner, once, until reviewed", async () => {
    const t = setup();
    const id = await ready(t);
    expect(await t.review.getMyCvSuggestions(OTHER, id)).toBeNull();
    expect(await t.review.getMyCvSuggestions(USER, "not-a-uuid")).toBeNull();
    expect((await t.review.getMyCvSuggestions(USER, id))?.proposal.skills).toEqual(["TypeScript"]);

    expect(await t.review.markMyCvReviewed(OTHER, id, "applied")).toBe(false);
    expect(await t.review.markMyCvReviewed(USER, id, "applied")).toBe(true);
    expect(await t.review.markMyCvReviewed(USER, id, "dismissed")).toBe(false);
    expect(await t.review.getMyCvSuggestions(USER, id)).toBeNull();
    // The claim alone is not the outcome: nothing is audited until the apply settles.
    expect(t.audit.map((a) => a.event)).not.toContain("cv.applied");
    await t.review.settleMyCvApply(USER, id, 2);
    expect(t.audit.map((a) => a.event)).toContain("cv.applied");
  });

  it("claims an apply once, so a second submission cannot add the same entries again", async () => {
    const t = setup();
    const id = await ready(t);
    const [first, second] = await Promise.all([
      t.review.markMyCvReviewed(USER, id, "applied"),
      t.review.markMyCvReviewed(USER, id, "applied"),
    ]);
    expect([first, second].sort()).toEqual([false, true]);
  });

  it("releases a claim that added nothing, so the user can correct the values and resubmit", async () => {
    const t = setup();
    const id = await ready(t);
    expect(await t.review.markMyCvReviewed(USER, id, "applied")).toBe(true);
    await t.review.settleMyCvApply(OTHER, id, 0);
    expect(await t.review.getMyCvSuggestions(USER, id)).toBeNull();

    await t.review.settleMyCvApply(USER, id, 0);
    expect((await t.review.getMyCvSuggestions(USER, id))?.proposal.skills).toEqual(["TypeScript"]);
    expect(t.audit.map((a) => a.event)).not.toContain("cv.applied");
    // A dismissed review is final and is never reopened.
    expect(await t.review.markMyCvReviewed(USER, id, "dismissed")).toBe(true);
    await t.review.settleMyCvApply(USER, id, 0);
    expect(await t.review.getMyCvSuggestions(USER, id)).toBeNull();
    expect(t.audit.map((a) => a.event)).toContain("cv.dismissed");
  });

  it("deletes the file first, then the row; a storage failure deletes nothing", async () => {
    const t = setup();
    const id = await ready(t);
    expect(await t.review.deleteMyCv(OTHER, id)).toEqual({ ok: false, reason: "not_found" });

    t.memory.state.failDelete = true;
    expect(await t.review.deleteMyCv(USER, id)).toEqual({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(t.rows).toHaveLength(1);

    t.memory.state.failDelete = false;
    expect(await t.review.deleteMyCv(USER, id)).toEqual({ ok: true });
    expect(t.rows).toHaveLength(0);
    expect(t.memory.objects.size).toBe(0);
    expect(t.audit.at(-1)).toMatchObject({ event: "cv.deleted", subjectId: id });
  });

  it("purges file, text and suggestions once purge_after has passed", async () => {
    const t = setup();
    const id = await ready(t);
    const recordAudit = vi.fn(async () => {});
    const later = () => new Date(Date.now() + 31 * 86_400_000);
    const recovery = createCvRecovery({
      repository: t.repository,
      queue: t.queue,
      storage: t.memory.storage,
      audit: { record: recordAudit },
      staleAfterMs: 60_000,
      now: later,
      logger: silentLogger().logger,
    });

    t.memory.state.failDelete = true;
    expect((await recovery.recover()).purged).toBe(0);
    expect(t.rows).toHaveLength(1);

    t.memory.state.failDelete = false;
    expect((await recovery.recover()).purged).toBe(1);
    expect(t.rows).toHaveLength(0);
    expect(t.memory.objects.size).toBe(0);
    expect(recordAudit).toHaveBeenCalledWith(USER.id, "cv.purged", { subjectId: id });
  });

  it("re-queues a stuck document and ends one whose attempts are used up", async () => {
    const t = setup();
    const result = await t.upload.uploadMyCv(USER, pdfUpload);
    if (!result.ok) throw new Error("upload failed");
    const recovery = createCvRecovery({
      repository: t.repository,
      queue: t.queue,
      storage: t.memory.storage,
      audit: { record: async () => {} },
      staleAfterMs: 60_000,
      now: () => new Date(Date.now() + 5 * 60_000),
      logger: silentLogger().logger,
    });
    t.queue.enqueue.mockClear();
    expect((await recovery.recover()).reenqueued).toBe(1);

    t.rows[0].status = "extracting";
    t.rows[0].attempts = 3;
    t.rows[0].updatedAt = new Date(Date.now() - 10 * 60_000);
    expect((await recovery.recover()).ended).toBe(1);
    // The failure stays visible to the user; the file is gone.
    expect(t.rows[0]).toMatchObject({
      status: "failed",
      failureCode: "retries_exhausted",
      storageKey: null,
    });
    expect(t.memory.objects.size).toBe(0);
  });
});
