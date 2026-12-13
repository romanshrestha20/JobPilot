import type { CvErrorCode, CvStatus } from "./domain/document-state";
import type { UploadResult } from "./application/upload-service";

export const CV_STATUS_LABELS: Record<CvStatus, string> = {
  pending: "Waiting to be checked",
  scanning: "Checking the file",
  extracting: "Reading your CV",
  ready: "Suggestions ready",
  rejected: "Not accepted",
  failed: "Could not be read",
};

const ERROR_MESSAGES: Record<CvErrorCode, string> = {
  malware_detected: "The malware scan flagged this file, so it was deleted without being opened.",
  unsupported_file: "This is not a PDF or Word (.docx) file JobPilot can read.",
  password_protected:
    "The file is password-protected. Save a copy without a password and upload that.",
  too_many_pages: "The CV has more than 10 pages.",
  too_much_text: "The CV has more text than JobPilot reads (about 20 000 characters).",
  no_text:
    "No text was found in the file. A scanned CV is an image; JobPilot does not read text from images.",
  unreadable_file: "The file could not be read. It may be damaged.",
  scan_unavailable: "The malware scanner was not available. Upload the file again later.",
  storage_unavailable: "The file could not be stored or read. Upload it again later.",
  file_missing: "The stored file was missing. Upload it again.",
  local_only_required:
    "CV reading needs the local model on this server, and it is not set up. Nothing was sent anywhere.",
  model_unavailable: "The local model did not answer. Upload the file again later.",
  extraction_failed: "The local model's answer could not be used. Upload the file again later.",
  nothing_found:
    "Nothing in the model's answer could be found in your CV, so there is nothing to suggest.",
  retries_exhausted: "Reading the CV kept failing. Upload it again later.",
  enqueue_failed: "The CV could not be queued for reading. Upload it again later.",
};

export function cvErrorMessage(code: CvErrorCode | null): string {
  return code ? ERROR_MESSAGES[code] : "";
}

const UPLOAD_MESSAGES: Record<Exclude<UploadResult, { ok: true }>["reason"], string> = {
  not_configured: "CV upload is not set up on this server.",
  consent_required: "Tick the box to confirm how your CV is handled.",
  unsupported_file:
    "Choose a PDF or Word (.docx) file. The file's name, type and content must agree.",
  too_large: "The file is larger than 5 MB.",
  empty_file: "The file is empty.",
  too_many_stored: "You already have 3 CVs stored. Delete one first.",
  daily_limit: "You have uploaded 10 CVs in the last 24 hours. Try again later.",
  storage_unavailable: "The file could not be stored. Please try again later.",
  enqueue_failed: "The CV could not be queued for reading. Please try again later.",
};

export function uploadErrorMessage(reason: keyof typeof UPLOAD_MESSAGES): string {
  return UPLOAD_MESSAGES[reason];
}
