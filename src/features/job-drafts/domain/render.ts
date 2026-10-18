import type { CoverContent, CvContent, DraftContent } from "./output";

/** The text a user starts editing from. Built from stored content, never from model text alone. */
export function renderDraftText(content: DraftContent): string {
  if (content.kind === "cover_letter") return renderCoverLetter(content);
  return renderCv(content);
}

function renderCoverLetter(content: CoverContent): string {
  return [content.greeting, ...content.paragraphs.map((p) => p.text), content.closing].join("\n\n");
}

function renderCv(content: CvContent): string {
  const sections = [`Professional summary\n${content.summary.text}`];
  if (content.skills.length > 0) {
    sections.push(
      `Skills (most relevant first)\n${content.skills.map((s) => `- ${s}`).join("\n")}`,
    );
  }
  if (content.bullets.length > 0) {
    sections.push(
      `Suggested experience bullets\n${content.bullets.map((b) => `- ${b.text}`).join("\n")}`,
    );
  }
  return sections.join("\n\n");
}

export const COVER_CLOSING = "Sincerely,\n[Your name]";

/** The greeting is built here, from the stored company, never written by the model. */
export function coverGreeting(company: string): string {
  const name = company.replace(/\s+/gu, " ").trim();
  return name ? `Dear Hiring Team at ${name},` : "Dear Hiring Team,";
}
