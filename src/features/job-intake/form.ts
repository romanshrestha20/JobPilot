import type { ZodIssue } from "zod";
import type { DuplicateJobDto } from "./service";
import type { JobDto } from "./validation";

/** String-only shape used to echo the form back after a validation error. */
export type JobFormValues = {
  title: string;
  company: string;
  location: string;
  sourceUrl: string;
  category: string;
  deadlineOn: string;
  description: string;
};

export type JobFormState =
  | { status: "idle"; values: JobFormValues }
  | { status: "error"; values: JobFormValues; fieldErrors: Record<string, string> }
  /** Not saved yet: these saved jobs look the same. The form offers "Save anyway". */
  | { status: "duplicate"; values: JobFormValues; duplicates: DuplicateJobDto[] };

export const EMPTY_JOB_FORM: JobFormValues = {
  title: "",
  company: "",
  location: "",
  sourceUrl: "",
  category: "",
  deadlineOn: "",
  description: "",
};

/** Populates the edit form from a saved job (optional fields become empty strings). */
export function toJobFormValues(job: JobDto): JobFormValues {
  return {
    title: job.title,
    company: job.company,
    location: job.location ?? "",
    sourceUrl: job.sourceUrl ?? "",
    category: job.category ?? "",
    deadlineOn: job.deadlineOn ?? "",
    description: job.description,
  };
}

const text = (formData: FormData, key: string): string => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/**
 * Reads named fields only, so unexpected form fields (including `userId` or `id`) are never
 * forwarded. The service's Zod schema does the real validation.
 */
export function readJobForm(formData: FormData): JobFormValues {
  return {
    title: text(formData, "title"),
    company: text(formData, "company"),
    location: text(formData, "location"),
    sourceUrl: text(formData, "sourceUrl"),
    category: text(formData, "category"),
    deadlineOn: text(formData, "deadlineOn"),
    description: text(formData, "description"),
  };
}

/** The "Save anyway" button of the duplicate warning; any other value means "check first". */
export function readAllowDuplicate(formData: FormData): boolean {
  return formData.get("allowDuplicate") === "1";
}

export function toFieldErrors(issues: readonly ZodIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = typeof issue.path[0] === "string" ? issue.path[0] : "form";
    errors[field] ??= issue.message;
  }
  return errors;
}

/** State of the dedicated status-change form on the job detail page. */
export type JobStatusFormState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };
