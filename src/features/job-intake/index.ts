import "server-only";
import { db } from "@/lib/db";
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

export const createMyJob = service.createMyJob;
export const listMyJobs = service.listMyJobs;
export const getMyJob = service.getMyJob;
export const updateMyJob = service.updateMyJob;
export const updateMyJobStatus = service.updateMyJobStatus;
export const deleteMyJob = service.deleteMyJob;
export const listMyJobFacets = service.listMyJobFacets;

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
export { DeleteJobForm } from "./ui/delete-job-form";
export { JobForm } from "./ui/job-form";
export { JobStatusBadge } from "./ui/job-status-badge";
export { JobStatusForm } from "./ui/job-status-form";
