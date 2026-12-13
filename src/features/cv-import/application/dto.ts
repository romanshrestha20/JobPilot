import type { CvErrorCode, CvStatus } from "../domain/document-state";
import type { CvFileKind } from "../domain/file-type";
import { type Proposal, proposalSchema } from "../domain/proposal";
import type { CvDocumentRecord } from "../repository";

/** What the owner sees of an uploaded CV. No storage key, no extracted text, no user id. */
export type CvDocumentDto = {
  id: string;
  displayName: string;
  fileKind: CvFileKind;
  sizeBytes: number;
  status: CvStatus;
  failureCode: CvErrorCode | null;
  createdAt: Date;
  readyAt: Date | null;
  reviewedAt: Date | null;
  reviewOutcome: "applied" | "dismissed" | null;
  /** When the file, its text and the suggestions are deleted. */
  purgeAfter: Date | null;
  fileStored: boolean;
};

export function toCvDocumentDto(row: CvDocumentRecord): CvDocumentDto {
  return {
    id: row.id,
    displayName: row.displayName,
    fileKind: row.fileKind as CvFileKind,
    sizeBytes: row.sizeBytes,
    status: row.status as CvStatus,
    failureCode: (row.failureCode as CvErrorCode | null) ?? null,
    createdAt: row.createdAt,
    readyAt: row.readyAt,
    reviewedAt: row.reviewedAt,
    reviewOutcome: (row.reviewOutcome as CvDocumentDto["reviewOutcome"]) ?? null,
    purgeAfter: row.purgeAfter,
    fileStored: row.storageKey !== null,
  };
}

/** The stored suggestions, re-validated on read; anything unexpected is treated as none. */
export function readProposal(row: CvDocumentRecord): Proposal | null {
  const parsed = proposalSchema.safeParse(row.proposal);
  return parsed.success ? parsed.data : null;
}
