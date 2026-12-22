import { z } from "zod";

export const evidenceSchema = z.strictObject({
  messageId: z.uuid(),
  quote: z.string().trim().min(1).max(500),
});
export type Evidence = z.infer<typeof evidenceSchema>;

/** Conservative normalization: whitespace and punctuation differences do not defeat containment. */
export function normalizeEvidenceText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function evidenceSupportsText(source: string, quote: string): boolean {
  const normalizedSource = normalizeEvidenceText(source);
  const normalizedQuote = normalizeEvidenceText(quote);
  return normalizedQuote.length > 0 && normalizedSource.includes(normalizedQuote);
}

export type EvidenceSource = { messageId: string; content: string };

export function validateEvidence(evidence: Evidence, sources: readonly EvidenceSource[]): boolean {
  const source = sources.find((candidate) => candidate.messageId === evidence.messageId);
  return source ? evidenceSupportsText(source.content, evidence.quote) : false;
}
