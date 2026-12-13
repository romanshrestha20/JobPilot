import { CV_LIMITS } from "./document-state";

export type CvFileKind = "pdf" | "docx";

const EXPECTED: Record<CvFileKind, { extension: string; mediaType: string }> = {
  pdf: { extension: ".pdf", mediaType: "application/pdf" },
  docx: {
    extension: ".docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
};

/** What a browser may send when it does not know the type; anything else must match exactly. */
const UNKNOWN_TYPES = new Set(["", "application/octet-stream"]);

export type FileCheck =
  | { ok: true; kind: CvFileKind; mediaType: string }
  | { ok: false; code: "unsupported_file" | "too_large" | "empty_file" };

/**
 * The upload gate (ADR 0017, decision 1): the extension, the declared type and the file's own
 * first bytes must all say PDF, or all say DOCX. The deep checks (pages, archive contents) run in
 * the worker after the malware scan.
 */
export function checkUploadedFile(input: {
  fileName: string;
  declaredType: string;
  bytes: Uint8Array;
}): FileCheck {
  if (input.bytes.byteLength === 0) return { ok: false, code: "empty_file" };
  if (input.bytes.byteLength > CV_LIMITS.maxBytes) return { ok: false, code: "too_large" };
  const name = input.fileName.toLowerCase();
  const kind = (Object.keys(EXPECTED) as CvFileKind[]).find((k) =>
    name.endsWith(EXPECTED[k].extension),
  );
  if (!kind) return { ok: false, code: "unsupported_file" };
  const declared = input.declaredType.toLowerCase().split(";")[0].trim();
  if (!UNKNOWN_TYPES.has(declared) && declared !== EXPECTED[kind].mediaType) {
    return { ok: false, code: "unsupported_file" };
  }
  if (detectSignature(input.bytes) !== kind) return { ok: false, code: "unsupported_file" };
  return { ok: true, kind, mediaType: EXPECTED[kind].mediaType };
}

/** `%PDF-` or a ZIP local file header (`PK\x03\x04`) at the start of the file. */
export function detectSignature(bytes: Uint8Array): CvFileKind | null {
  const head = Buffer.from(bytes.subarray(0, 5));
  if (head.toString("latin1") === "%PDF-") return "pdf";
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return "docx";
  return null;
}

/**
 * The name shown back to the user: the last path segment, without control or bidirectional
 * override characters, at most 200 characters. It is display text only, never a path or a key.
 */
export function displayFileName(fileName: string): string {
  const last = fileName.split(/[\\/]/).pop() ?? "";
  const clean = last
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, CV_LIMITS.fileNameMax);
  return clean || "CV";
}
