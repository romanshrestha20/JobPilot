import type { ZodError } from "zod";
import { jobIdSchema, type JobStatus } from "../validation";
import type { InterviewRecord, TrackingRepository } from "./repository";

/** The CHECK constraints guarantee these values; the cast only narrows the stored text. */
const toInterviewDto = (record: InterviewRecord): InterviewDto => ({
  ...record,
  kind: record.kind as InterviewKind,
  outcome: record.outcome as InterviewOutcome,
});
import {
  type InterviewDto,
  type InterviewKind,
  type InterviewOutcome,
  type NoteDto,
  type TrackingDto,
  TRACKING_LIMITS,
  datesInputSchema,
  interviewIdSchema,
  interviewInputSchema,
  interviewOutcomeInputSchema,
  noteIdSchema,
  noteInputSchema,
} from "./validation";

/** `not_found` covers a missing job, a malformed id and a job owned by someone else alike. */
export type AddNoteResult =
  | { ok: true; note: NoteDto }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "limit" }
  | { ok: false; reason: "invalid"; errors: ZodError["issues"] };

export type AddInterviewResult =
  | { ok: true; interview: InterviewDto }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "limit" }
  | { ok: false; reason: "invalid"; errors: ZodError["issues"] };

export type UpdateInterviewOutcomeResult =
  | { ok: true }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid"; errors: ZodError["issues"] };

export type UpdateDatesResult =
  | { ok: true; appliedOn: string | null; followUpOn: string | null }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid"; errors: ZodError["issues"] };

/**
 * Use cases for the notes, history and dates of the signed-in user's own jobs. The owner is
 * always the authenticated user passed in, never a value from request input, and a job that
 * does not exist is indistinguishable from one that belongs to someone else.
 */
export function createTrackingService(
  repository: TrackingRepository,
  /** Whether `userId` owns the job; used to answer invalid input the same way for non-owners. */
  ownsJob: (userId: string, jobId: string) => Promise<boolean>,
) {
  return {
    async getTracking(user: { id: string }, jobId: string): Promise<TrackingDto> {
      if (!jobIdSchema.safeParse(jobId).success) return { notes: [], history: [], interviews: [] };
      const [notes, history, interviews] = await Promise.all([
        repository.listNotes(user.id, jobId, TRACKING_LIMITS.notesPerJob),
        repository.listHistory(user.id, jobId, TRACKING_LIMITS.historyShown),
        repository.listInterviews(user.id, jobId, TRACKING_LIMITS.interviewsPerJob),
      ]);
      return {
        notes,
        interviews: interviews.map(toInterviewDto),
        history: history.map((event) => ({
          ...event,
          fromStatus: event.fromStatus as JobStatus,
          toStatus: event.toStatus as JobStatus,
        })),
      };
    },

    async addNote(user: { id: string }, jobId: string, input: unknown): Promise<AddNoteResult> {
      if (!jobIdSchema.safeParse(jobId).success) return { ok: false, reason: "not_found" };

      const parsed = noteInputSchema.safeParse(input);
      if (!parsed.success) {
        // A non-owner gets "not found" whatever they submit.
        if (!(await ownsJob(user.id, jobId))) return { ok: false, reason: "not_found" };
        return { ok: false, reason: "invalid", errors: parsed.error.issues };
      }

      const result = await repository.addNote(
        user.id,
        jobId,
        parsed.data.body,
        TRACKING_LIMITS.notesPerJob,
      );
      if (result === null) return { ok: false, reason: "not_found" };
      if (result === "limit") return { ok: false, reason: "limit" };
      return { ok: true, note: result };
    },

    async deleteNote(user: { id: string }, jobId: string, noteId: string): Promise<boolean> {
      if (!jobIdSchema.safeParse(jobId).success || !noteIdSchema.safeParse(noteId).success) {
        return false;
      }
      return repository.deleteNote(user.id, jobId, noteId);
    },

    async addInterview(
      user: { id: string },
      jobId: string,
      input: unknown,
    ): Promise<AddInterviewResult> {
      if (!jobIdSchema.safeParse(jobId).success) return { ok: false, reason: "not_found" };

      const parsed = interviewInputSchema.safeParse(input);
      if (!parsed.success) {
        if (!(await ownsJob(user.id, jobId))) return { ok: false, reason: "not_found" };
        return { ok: false, reason: "invalid", errors: parsed.error.issues };
      }

      const result = await repository.addInterview(
        user.id,
        jobId,
        parsed.data,
        TRACKING_LIMITS.interviewsPerJob,
      );
      if (result === null) return { ok: false, reason: "not_found" };
      if (result === "limit") return { ok: false, reason: "limit" };
      return { ok: true, interview: toInterviewDto(result) };
    },

    async updateInterviewOutcome(
      user: { id: string },
      jobId: string,
      interviewId: string,
      input: unknown,
    ): Promise<UpdateInterviewOutcomeResult> {
      if (
        !jobIdSchema.safeParse(jobId).success ||
        !interviewIdSchema.safeParse(interviewId).success
      ) {
        return { ok: false, reason: "not_found" };
      }
      const parsed = interviewOutcomeInputSchema.safeParse(input);
      if (!parsed.success) {
        if (!(await ownsJob(user.id, jobId))) return { ok: false, reason: "not_found" };
        return { ok: false, reason: "invalid", errors: parsed.error.issues };
      }
      const updated = await repository.updateInterviewOutcome(
        user.id,
        jobId,
        interviewId,
        parsed.data.outcome,
      );
      return updated ? { ok: true } : { ok: false, reason: "not_found" };
    },

    async deleteInterview(
      user: { id: string },
      jobId: string,
      interviewId: string,
    ): Promise<boolean> {
      if (
        !jobIdSchema.safeParse(jobId).success ||
        !interviewIdSchema.safeParse(interviewId).success
      ) {
        return false;
      }
      return repository.deleteInterview(user.id, jobId, interviewId);
    },

    async updateDates(
      user: { id: string },
      jobId: string,
      input: unknown,
    ): Promise<UpdateDatesResult> {
      if (!jobIdSchema.safeParse(jobId).success) return { ok: false, reason: "not_found" };

      const parsed = datesInputSchema.safeParse(input);
      if (!parsed.success) {
        if (!(await ownsJob(user.id, jobId))) return { ok: false, reason: "not_found" };
        return { ok: false, reason: "invalid", errors: parsed.error.issues };
      }

      const row = await repository.updateDates(user.id, jobId, parsed.data);
      return row ? { ok: true, ...row } : { ok: false, reason: "not_found" };
    },
  };
}

export type TrackingService = ReturnType<typeof createTrackingService>;
