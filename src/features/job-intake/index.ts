import "server-only";
import { createAuditRepository } from "@/lib/audit";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { createPublicJsonFetch } from "@/lib/net/public-json-fetch";
import type { JobFormValues } from "./form";
import { createJobImportService } from "./import/import-service";
import { JOB_API_HOSTS } from "./import/sources";
import { createJobRepository } from "./repository";
import { createJobService } from "./service";
import { createTrackingRepository } from "./tracking/repository";
import { createTrackingService } from "./tracking/service";

// Composition root: the only place the concrete database is bound to the use cases.
const jobRepository = createJobRepository(db);
const service = createJobService(jobRepository);
const tracking = createTrackingService(
  createTrackingRepository(db),
  async (userId, jobId) => (await jobRepository.findForUser(userId, jobId)) !== null,
);

// Job import from a pasted link (ADR 0018): approved source APIs only, switched on per source.
const audit = createAuditRepository(db);
const importService = createJobImportService({
  enabledSources: env.JOB_IMPORT_SOURCES,
  getJson: createPublicJsonFetch({ allowedHosts: JOB_API_HOSTS }),
  audit,
  secret: env.BETTER_AUTH_SECRET,
});

export const createMyJob = service.createMyJob;
export const previewJobImport = importService.previewJobImport;
export const jobImportEnabled = () => env.JOB_IMPORT_SOURCES.length > 0;

/**
 * Saves the "Add a job" form. With an import proof from `previewJobImport` for this user and
 * link, the job keeps its import source and time, and `job.imported` is recorded; without one
 * (or with a forged or expired one) it is an ordinary manual job.
 */
export async function createMyJobFromForm(
  user: { id: string },
  values: JobFormValues,
  options: { allowDuplicate: boolean; importToken: string | null },
) {
  const result = await service.createMyJob(user, values, {
    allowDuplicate: options.allowDuplicate,
    verifyImport: options.importToken
      ? (sourceUrl) => importService.verifyProvenance(user, sourceUrl, options.importToken)
      : undefined,
  });
  if (result.ok && result.job.importSource) {
    try {
      await audit.record(user.id, "job.imported", {
        provider: result.job.importSource,
        subjectId: result.job.id,
      });
    } catch {
      log.error({ event: "audit.write_failed", code: "job.imported", userId: user.id });
    }
  }
  return result;
}
export const listMyJobs = service.listMyJobs;
export const getMyJob = service.getMyJob;
export const updateMyJob = service.updateMyJob;
export const updateMyJobStatus = service.updateMyJobStatus;
export const deleteMyJob = service.deleteMyJob;
export const listMyJobFacets = service.listMyJobFacets;

/** Saves a reviewed discovery result with its provider provenance. */
export async function createMyDiscoveredJob(
  user: { id: string },
  input: {
    title: string;
    company: string;
    location: string | null;
    sourceUrl: string;
    description: string;
    provider: "arbeitnow" | "remotive";
  },
) {
  const result = await service.createMyJob(
    user,
    {
      title: input.title,
      company: input.company || "Unknown company",
      location: input.location,
      sourceUrl: input.sourceUrl,
      category: null,
      deadlineOn: null,
      description: input.description || `${input.title} at ${input.company || "Unknown company"}`,
    },
    {
      allowDuplicate: false,
      verifyImport: () => ({ source: input.provider, importedAt: new Date() }),
    },
  );
  if (result.ok && result.job.importSource) {
    try {
      await audit.record(user.id, "job.imported", {
        provider: result.job.importSource,
        subjectId: result.job.id,
      });
    } catch {
      log.error({ event: "audit.write_failed", code: "job.imported", userId: user.id });
    }
  }
  return result;
}

export const getMyJobTracking = tracking.getTracking;
export const addMyJobNote = tracking.addNote;
export const deleteMyJobNote = tracking.deleteNote;
export const updateMyJobDates = tracking.updateDates;
export const addMyJobInterview = tracking.addInterview;
export const updateMyJobInterviewOutcome = tracking.updateInterviewOutcome;
export const deleteMyJobInterview = tracking.deleteInterview;

export { JOBS_PAGE_SIZE, parsePage } from "./service";
export type {
  CreateJobResult,
  DuplicateJobDto,
  JobFacets,
  JobsPage,
  UpdateJobResult,
  UpdateJobStatusResult,
} from "./service";
export { DEADLINE_SOON_DAYS, FACET_FIELDS, type FacetField } from "./repository";
export { parseDeadlineFilter, parseFacetValue } from "./validation";
export { toJobFormValues } from "./form";
export type { JobFormState, JobFormValues, JobStatusFormState } from "./form";
export type { JobListFilter } from "./repository";
export type { JobDto, JobStatus, JobSummaryDto } from "./validation";
export type {
  AddInterviewResult,
  AddNoteResult,
  UpdateDatesResult,
  UpdateInterviewOutcomeResult,
} from "./tracking/service";
export type { InterviewDto, NoteDto, StatusChangeDto, TrackingDto } from "./tracking/validation";
export { parseFollowUpFilter, parseSearchQuery, TRACKING_LIMITS } from "./tracking/validation";
export { StatusHistory } from "./tracking/ui/status-history";
export { TrackingDatesForm } from "./tracking/ui/dates-form";
export { NotesSection } from "./tracking/ui/notes-section";
export { InterviewsSection } from "./tracking/ui/interviews-section";
export { JOB_LIMITS, JOB_STATUSES, JOB_STATUS_LABELS, parseJobStatus } from "./validation";
export {
  addMyJobTag,
  addMyJobTag as addJobTag,
  createMySavedSearch,
  listMyJobTags,
  listMySavedSearches,
  removeMyJobTag,
  removeMySavedSearch,
  savedSearchInputSchema,
} from "./saved-search";
export type { SavedSearchDto, SavedSearchInput } from "./saved-search";
export { DeleteJobForm } from "./ui/delete-job-form";
export { JobForm } from "./ui/job-form";
export { NewJobForm } from "./ui/new-job-form";
export { JOB_SOURCE_LABELS } from "./import/sources";
export { JobStatusBadge } from "./ui/job-status-badge";
export { JobStatusForm } from "./ui/job-status-form";
