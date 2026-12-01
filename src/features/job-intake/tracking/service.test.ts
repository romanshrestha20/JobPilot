import { describe, expect, it, vi } from "vitest";
import type { TrackingRepository } from "./repository";
import { createTrackingService } from "./service";
import { TRACKING_LIMITS } from "./validation";

const JOB = "11111111-1111-4111-8111-111111111111";
const NOTE = "22222222-2222-4222-8222-222222222222";
const alice = { id: "user-alice" };
const INTERVIEW = "33333333-3333-4333-8333-333333333333";
const noteRecord = { id: NOTE, body: "hello", createdAt: new Date("2026-01-01T00:00:00Z") };
const interviewRecord = {
  id: INTERVIEW,
  scheduledOn: "2026-03-02",
  kind: "technical",
  outcome: "pending",
  notes: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

function fakes(owns = true) {
  const repository = {
    listNotes: vi.fn<TrackingRepository["listNotes"]>(async () => [noteRecord]),
    listHistory: vi.fn<TrackingRepository["listHistory"]>(async () => []),
    addNote: vi.fn<TrackingRepository["addNote"]>(async () => noteRecord),
    deleteNote: vi.fn<TrackingRepository["deleteNote"]>(async () => true),
    updateDates: vi.fn<TrackingRepository["updateDates"]>(async (_u, _j, dates) => dates),
    listInterviews: vi.fn<TrackingRepository["listInterviews"]>(async () => [interviewRecord]),
    addInterview: vi.fn<TrackingRepository["addInterview"]>(async () => interviewRecord),
    updateInterviewOutcome: vi.fn<TrackingRepository["updateInterviewOutcome"]>(async () => true),
    deleteInterview: vi.fn<TrackingRepository["deleteInterview"]>(async () => true),
  } satisfies TrackingRepository;
  const ownsJob = vi.fn(async () => owns);
  return { repository, ownsJob, service: createTrackingService(repository, ownsJob) };
}

describe("tracking service: notes", () => {
  it("adds a trimmed note for the authenticated user", async () => {
    const { repository, service } = fakes();
    const result = await service.addNote(alice, JOB, { body: "  Spoke to Sam  " });
    expect(repository.addNote).toHaveBeenCalledWith(
      "user-alice",
      JOB,
      "Spoke to Sam",
      TRACKING_LIMITS.notesPerJob,
    );
    expect(result).toEqual({ ok: true, note: noteRecord });
  });

  it("never lets request input choose the owner", async () => {
    const { repository, service } = fakes();
    const result = await service.addNote(alice, JOB, { body: "x", userId: "user-bob" });
    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    expect(repository.addNote).not.toHaveBeenCalled();
  });

  it("answers a non-owner 'not found' whatever they submit", async () => {
    const { repository, service } = fakes(false);
    const invalid = await service.addNote(alice, JOB, { body: "" });
    expect(invalid).toEqual({ ok: false, reason: "not_found" });
    repository.addNote.mockResolvedValueOnce(null);
    const valid = await service.addNote(alice, JOB, { body: "text" });
    expect(valid).toEqual({ ok: false, reason: "not_found" });
  });

  it("reports validation errors to the owner, without calling the repository", async () => {
    const { repository, service } = fakes();
    const result = await service.addNote(alice, JOB, { body: " " });
    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    expect(repository.addNote).not.toHaveBeenCalled();
  });

  it("reports a full note list", async () => {
    const { repository, service } = fakes();
    repository.addNote.mockResolvedValueOnce("limit");
    expect(await service.addNote(alice, JOB, { body: "x" })).toEqual({
      ok: false,
      reason: "limit",
    });
  });

  it("treats a malformed job or note id as not found without touching the repository", async () => {
    const { repository, ownsJob, service } = fakes();
    expect(await service.addNote(alice, "not-a-uuid", { body: "x" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await service.deleteNote(alice, "not-a-uuid", NOTE)).toBe(false);
    expect(await service.deleteNote(alice, JOB, "not-a-uuid")).toBe(false);
    expect(await service.updateDates(alice, "nope", {})).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await service.getTracking(alice, "nope")).toEqual({
      notes: [],
      history: [],
      interviews: [],
    });
    expect(ownsJob).not.toHaveBeenCalled();
    for (const method of Object.values(repository)) expect(method).not.toHaveBeenCalled();
  });

  it("deletes through the repository with the session user", async () => {
    const { repository, service } = fakes();
    expect(await service.deleteNote(alice, JOB, NOTE)).toBe(true);
    expect(repository.deleteNote).toHaveBeenCalledWith("user-alice", JOB, NOTE);
  });
});

describe("tracking service: dates", () => {
  it("saves both dates, clearing an empty one", async () => {
    const { repository, service } = fakes();
    const result = await service.updateDates(alice, JOB, {
      appliedOn: "2026-03-01",
      followUpOn: "",
    });
    expect(repository.updateDates).toHaveBeenCalledWith("user-alice", JOB, {
      appliedOn: "2026-03-01",
      followUpOn: null,
    });
    expect(result).toEqual({ ok: true, appliedOn: "2026-03-01", followUpOn: null });
  });

  it("rejects impossible dates before they reach the database", async () => {
    const { repository, service } = fakes();
    const result = await service.updateDates(alice, JOB, { appliedOn: "2026-02-30" });
    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    expect(repository.updateDates).not.toHaveBeenCalled();
  });

  it("answers a non-owner 'not found' for invalid and for valid input alike", async () => {
    const { repository, service } = fakes(false);
    expect(await service.updateDates(alice, JOB, { appliedOn: "bad" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    repository.updateDates.mockResolvedValueOnce(null);
    expect(await service.updateDates(alice, JOB, { appliedOn: "2026-03-01" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("tracking service: reading", () => {
  it("returns notes and history for the session user, bounded", async () => {
    const { repository, service } = fakes();
    repository.listHistory.mockResolvedValueOnce([
      { id: "e1", fromStatus: "saved", toStatus: "applied", createdAt: new Date() },
    ]);
    const tracking = await service.getTracking(alice, JOB);
    expect(repository.listNotes).toHaveBeenCalledWith(
      "user-alice",
      JOB,
      TRACKING_LIMITS.notesPerJob,
    );
    expect(repository.listHistory).toHaveBeenCalledWith(
      "user-alice",
      JOB,
      TRACKING_LIMITS.historyShown,
    );
    expect(repository.listInterviews).toHaveBeenCalledWith(
      "user-alice",
      JOB,
      TRACKING_LIMITS.interviewsPerJob,
    );
    expect(tracking.notes).toHaveLength(1);
    expect(tracking.interviews).toEqual([interviewRecord]);
    expect(tracking.history[0]).toMatchObject({ fromStatus: "saved", toStatus: "applied" });
  });
});

describe("tracking service: interviews", () => {
  it("adds an interview for the session user, defaulting the result and trimming notes", async () => {
    const { repository, service } = fakes();
    const result = await service.addInterview(alice, JOB, {
      scheduledOn: "2026-03-02",
      kind: "technical",
      notes: "  Live coding\r\nwith two engineers  ",
    });
    expect(repository.addInterview).toHaveBeenCalledWith(
      "user-alice",
      JOB,
      {
        scheduledOn: "2026-03-02",
        kind: "technical",
        outcome: "pending",
        notes: "Live coding\nwith two engineers",
      },
      TRACKING_LIMITS.interviewsPerJob,
    );
    expect(result).toEqual({ ok: true, interview: interviewRecord });
  });

  it("stores empty notes as null", async () => {
    const { repository, service } = fakes();
    await service.addInterview(alice, JOB, {
      scheduledOn: "2026-03-02",
      kind: "final",
      outcome: "passed",
      notes: "   ",
    });
    expect(repository.addInterview.mock.calls[0][2]).toMatchObject({
      outcome: "passed",
      notes: null,
    });
  });

  it.each([
    ["no date", { kind: "technical" }],
    ["an impossible date", { scheduledOn: "2026-02-30", kind: "technical" }],
    ["a date out of range", { scheduledOn: "1999-12-31", kind: "technical" }],
    ["an unknown kind", { scheduledOn: "2026-03-02", kind: "coffee" }],
    ["an unknown result", { scheduledOn: "2026-03-02", kind: "final", outcome: "hired" }],
    ["control characters", { scheduledOn: "2026-03-02", kind: "final", notes: "a\u0000b" }],
    ["notes too long", { scheduledOn: "2026-03-02", kind: "final", notes: "x".repeat(2_001) }],
    ["an owner field", { scheduledOn: "2026-03-02", kind: "final", userId: "user-bob" }],
  ])("refuses %s without calling the repository", async (_name, input) => {
    const { repository, service } = fakes();
    expect(await service.addInterview(alice, JOB, input)).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(repository.addInterview).not.toHaveBeenCalled();
  });

  it("answers a non-owner 'not found' for invalid and for valid input alike", async () => {
    const { repository, service } = fakes(false);
    expect(await service.addInterview(alice, JOB, { kind: "x" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    repository.addInterview.mockResolvedValueOnce(null);
    expect(
      await service.addInterview(alice, JOB, { scheduledOn: "2026-03-02", kind: "final" }),
    ).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("reports a full interview list", async () => {
    const { repository, service } = fakes();
    repository.addInterview.mockResolvedValueOnce("limit");
    expect(
      await service.addInterview(alice, JOB, { scheduledOn: "2026-03-02", kind: "final" }),
    ).toEqual({ ok: false, reason: "limit" });
  });

  it("updates the result only with a known value, scoped to the session user", async () => {
    const { repository, service } = fakes();
    expect(
      await service.updateInterviewOutcome(alice, JOB, INTERVIEW, { outcome: "passed" }),
    ).toEqual({
      ok: true,
    });
    expect(repository.updateInterviewOutcome).toHaveBeenCalledWith(
      "user-alice",
      JOB,
      INTERVIEW,
      "passed",
    );
    expect(
      await service.updateInterviewOutcome(alice, JOB, INTERVIEW, { outcome: "hired" }),
    ).toMatchObject({ ok: false, reason: "invalid" });
    repository.updateInterviewOutcome.mockResolvedValueOnce(false);
    expect(
      await service.updateInterviewOutcome(alice, JOB, INTERVIEW, { outcome: "cancelled" }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  it("treats malformed ids as not found without touching the repository", async () => {
    const { repository, ownsJob, service } = fakes();
    expect(await service.addInterview(alice, "nope", {})).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await service.updateInterviewOutcome(alice, JOB, "nope", { outcome: "passed" })).toEqual(
      { ok: false, reason: "not_found" },
    );
    expect(
      await service.updateInterviewOutcome(alice, "nope", INTERVIEW, { outcome: "passed" }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await service.deleteInterview(alice, JOB, "nope")).toBe(false);
    expect(await service.deleteInterview(alice, "nope", INTERVIEW)).toBe(false);
    expect(ownsJob).not.toHaveBeenCalled();
    for (const method of Object.values(repository)) expect(method).not.toHaveBeenCalled();
  });

  it("deletes through the repository with the session user", async () => {
    const { repository, service } = fakes();
    expect(await service.deleteInterview(alice, JOB, INTERVIEW)).toBe(true);
    expect(repository.deleteInterview).toHaveBeenCalledWith("user-alice", JOB, INTERVIEW);
  });
});
