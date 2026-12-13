import { extractDocxText } from "./docx";
import { extractPdfText } from "./pdf";
import type { ParseResult } from "./types";

export type FileKind = "pdf" | "docx";

export type ParseLimits = { maxPages: number; maxChars: number };

/**
 * Text of an uploaded CV, already scanned. The text is normalised (Unicode NFKC, control
 * characters other than tab and newline removed, runs of blank lines collapsed) so grounding
 * compares like with like. A file with almost no text (a scanned image) fails as `no_text`:
 * JobPilot does no OCR.
 */
export async function parseCvFile(
  kind: FileKind,
  bytes: Uint8Array,
  limits: ParseLimits,
): Promise<ParseResult> {
  const result =
    kind === "pdf"
      ? await extractPdfText(bytes, { maxPages: limits.maxPages, maxChars: limits.maxChars })
      : extractDocxText(bytes, { maxChars: limits.maxChars });
  if (!result.ok) return result;
  const text = normaliseCvText(result.text);
  if (text.replace(/\s/g, "").length < 40) return { ok: false, code: "no_text" };
  return { ok: true, text };
}

export function normaliseCvText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/­/g, "")
    .replace(/[^\P{Cc}\t\n]/gu, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type { ParseFailure, ParseResult } from "./types";
