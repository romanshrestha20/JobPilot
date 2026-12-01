import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const addMyJobNote = vi.fn();
const deleteMyJobNote = vi.fn();
const updateMyJobDates = vi.fn();
const addMyJobInterview = vi.fn();
const updateMyJobInterviewOutcome = vi.fn();
const deleteMyJobInterview = vi.fn();
const revalidatePath = vi.fn();
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/features/identity/server", () => ({ requireUser }));
vi.mock("../index", () => ({
  addMyJobNote,
  deleteMyJobNote,
  updateMyJobDates,
  addMyJobInterview,
  updateMyJobInterviewOutcome,
  deleteMyJobInterview,
}));

const {
  addNoteAction,
  deleteNoteAction,
  updateDatesAction,
  addInterviewAction,
  updateInterviewOutcomeAction,
  deleteInterviewAction,
} = await import("./actions");

const ID = "11111111-1111-4111-8111-111111111111";
const NOTE = "22222222-2222-4222-8222-222222222222";
const INTERVIEW = "33333333-3333-4333-8333-333333333333";
const idle = { status: "idle" } as const;

function form(entries: [string, string][]) {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
}

beforeEach(() => {
  for (const mock of [
    requireUser,
    addMyJobNote,
    deleteMyJobNote,
    updateMyJobDates,
    addMyJobInterview,
    updateMyJobInterviewOutcome,
    deleteMyJobInterview,
    revalidatePath,
  ]) {
    mock.mockReset();
  }
  requireUser.mockResolvedValue({ id: "user-alice" });
});

describe("addNoteAction", () => {
  it("requires a signed-in user before anything else", async () => {
    requireUser.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    await expect(addNoteAction(idle, form([["jobId", ID]]))).rejects.toThrow("NEXT_REDIRECT");
    expect(addMyJobNote).not.toHaveBeenCalled();
  });

  it("passes only the session user, the job id and the text on", async () => {
    addMyJobNote.mockResolvedValueOnce({ ok: true, note: {} });
    const state = await addNoteAction(
      idle,
      form([
        ["jobId", ID],
        ["body", "Hello"],
        ["userId", "user-bob"],
      ]),
    );
    expect(addMyJobNote).toHaveBeenCalledWith({ id: "user-alice" }, ID, { body: "Hello" });
    expect(state).toEqual({ status: "success", message: "Note added." });
    expect(revalidatePath).toHaveBeenCalledWith(`/jobs/${ID}`);
  });

  it("is a plain 404 for a job that is not the user's", async () => {
    addMyJobNote.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    await expect(
      addNoteAction(
        idle,
        form([
          ["jobId", ID],
          ["body", "x"],
        ]),
      ),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("echoes the text back with the message when the note is invalid", async () => {
    addMyJobNote.mockResolvedValueOnce({
      ok: false,
      reason: "invalid",
      errors: [{ path: ["body"], message: "Write a note before adding it." }],
    });
    const state = await addNoteAction(
      idle,
      form([
        ["jobId", ID],
        ["body", " "],
      ]),
    );
    expect(state).toEqual({
      status: "error",
      body: " ",
      message: "Write a note before adding it.",
    });
  });

  it("explains a full note list", async () => {
    addMyJobNote.mockResolvedValueOnce({ ok: false, reason: "limit" });
    const state = await addNoteAction(
      idle,
      form([
        ["jobId", ID],
        ["body", "x"],
      ]),
    );
    expect(state).toMatchObject({ status: "error", message: expect.stringContaining("at most") });
  });
});

describe("deleteNoteAction", () => {
  it("deletes for the session user and refreshes the page", async () => {
    deleteMyJobNote.mockResolvedValueOnce(true);
    await deleteNoteAction(
      form([
        ["jobId", ID],
        ["noteId", NOTE],
      ]),
    );
    expect(deleteMyJobNote).toHaveBeenCalledWith({ id: "user-alice" }, ID, NOTE);
    expect(revalidatePath).toHaveBeenCalledWith(`/jobs/${ID}`);
  });

  it("is a plain 404 when nothing was deleted", async () => {
    deleteMyJobNote.mockResolvedValueOnce(false);
    await expect(
      deleteNoteAction(
        form([
          ["jobId", ID],
          ["noteId", NOTE],
        ]),
      ),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("updateDatesAction", () => {
  it("saves the dates and refreshes the detail page and the list", async () => {
    updateMyJobDates.mockResolvedValueOnce({ ok: true, appliedOn: "2026-03-01", followUpOn: null });
    const state = await updateDatesAction(
      idle,
      form([
        ["jobId", ID],
        ["appliedOn", "2026-03-01"],
        ["followUpOn", ""],
        ["status", "offered"],
      ]),
    );
    expect(updateMyJobDates).toHaveBeenCalledWith({ id: "user-alice" }, ID, {
      appliedOn: "2026-03-01",
      followUpOn: "",
    });
    expect(state).toEqual({ status: "success", message: "Dates saved." });
    expect(revalidatePath).toHaveBeenCalledWith("/jobs");
  });

  it("returns field errors with the submitted values", async () => {
    updateMyJobDates.mockResolvedValueOnce({
      ok: false,
      reason: "invalid",
      errors: [{ path: ["appliedOn"], message: "Applied date must be a real date." }],
    });
    const state = await updateDatesAction(
      idle,
      form([
        ["jobId", ID],
        ["appliedOn", "2026-02-30"],
        ["followUpOn", ""],
      ]),
    );
    expect(state).toEqual({
      status: "error",
      values: { appliedOn: "2026-02-30", followUpOn: "" },
      fieldErrors: { appliedOn: "Applied date must be a real date." },
    });
  });

  it("is a plain 404 for a job that is not the user's", async () => {
    updateMyJobDates.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    await expect(updateDatesAction(idle, form([["jobId", ID]]))).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("interview actions", () => {
  const fields: [string, string][] = [
    ["jobId", ID],
    ["scheduledOn", "2026-03-02"],
    ["kind", "technical"],
    ["outcome", "pending"],
    ["notes", "Live coding"],
  ];

  it("require a signed-in user before anything else", async () => {
    requireUser.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(addInterviewAction(idle, form(fields))).rejects.toThrow("NEXT_REDIRECT");
    await expect(updateInterviewOutcomeAction(idle, form(fields))).rejects.toThrow("NEXT_REDIRECT");
    await expect(deleteInterviewAction(form(fields))).rejects.toThrow("NEXT_REDIRECT");
    expect(addMyJobInterview).not.toHaveBeenCalled();
    expect(updateMyJobInterviewOutcome).not.toHaveBeenCalled();
    expect(deleteMyJobInterview).not.toHaveBeenCalled();
  });

  it("pass only the session user, the job id and the named fields on", async () => {
    addMyJobInterview.mockResolvedValueOnce({ ok: true, interview: {} });
    const state = await addInterviewAction(idle, form([...fields, ["userId", "user-bob"]]));
    expect(addMyJobInterview).toHaveBeenCalledWith({ id: "user-alice" }, ID, {
      scheduledOn: "2026-03-02",
      kind: "technical",
      outcome: "pending",
      notes: "Live coding",
    });
    expect(state).toEqual({ status: "success", message: "Interview added." });
    expect(revalidatePath).toHaveBeenCalledWith(`/jobs/${ID}`);
  });

  it("echo the values and field errors when adding fails, and say when the list is full", async () => {
    addMyJobInterview.mockResolvedValueOnce({
      ok: false,
      reason: "invalid",
      errors: [{ path: ["scheduledOn"], message: "Interview date must be a real date." }],
    });
    const invalid = await addInterviewAction(idle, form(fields));
    expect(invalid).toMatchObject({
      status: "error",
      values: { scheduledOn: "2026-03-02", notes: "Live coding" },
      fieldErrors: { scheduledOn: "Interview date must be a real date." },
    });
    addMyJobInterview.mockResolvedValueOnce({ ok: false, reason: "limit" });
    expect(await addInterviewAction(idle, form(fields))).toMatchObject({
      status: "error",
      message: expect.stringMatching(/at most 30 interviews/),
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("are a plain 404 for a job or interview that is not the user's", async () => {
    addMyJobInterview.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    await expect(addInterviewAction(idle, form(fields))).rejects.toThrow("NEXT_NOT_FOUND");
    updateMyJobInterviewOutcome.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    await expect(
      updateInterviewOutcomeAction(idle, form([...fields, ["interviewId", INTERVIEW]])),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    deleteMyJobInterview.mockResolvedValueOnce(false);
    await expect(
      deleteInterviewAction(form([...fields, ["interviewId", INTERVIEW]])),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("save a result with the session user and only the outcome field", async () => {
    updateMyJobInterviewOutcome.mockResolvedValueOnce({ ok: true });
    const state = await updateInterviewOutcomeAction(
      idle,
      form([
        ["jobId", ID],
        ["interviewId", INTERVIEW],
        ["outcome", "passed"],
        ["userId", "user-bob"],
      ]),
    );
    expect(updateMyJobInterviewOutcome).toHaveBeenCalledWith({ id: "user-alice" }, ID, INTERVIEW, {
      outcome: "passed",
    });
    expect(state).toEqual({ status: "success", message: "Result saved." });
  });

  it("delete with the session user", async () => {
    deleteMyJobInterview.mockResolvedValueOnce(true);
    await deleteInterviewAction(
      form([
        ["jobId", ID],
        ["interviewId", INTERVIEW],
      ]),
    );
    expect(deleteMyJobInterview).toHaveBeenCalledWith({ id: "user-alice" }, ID, INTERVIEW);
    expect(revalidatePath).toHaveBeenCalledWith(`/jobs/${ID}`);
  });
});
