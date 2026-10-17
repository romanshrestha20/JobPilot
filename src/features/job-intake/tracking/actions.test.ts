import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const addMyJobNote = vi.fn();
const deleteMyJobNote = vi.fn();
const updateMyJobDates = vi.fn();
const revalidatePath = vi.fn();
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/features/identity/server", () => ({ requireUser }));
vi.mock("../index", () => ({ addMyJobNote, deleteMyJobNote, updateMyJobDates }));

const { addNoteAction, deleteNoteAction, updateDatesAction } = await import("./actions");

const ID = "11111111-1111-4111-8111-111111111111";
const NOTE = "22222222-2222-4222-8222-222222222222";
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
