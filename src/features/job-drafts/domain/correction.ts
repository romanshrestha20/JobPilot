import { type DropReason, type GroundedCover, type GroundedCv, sameItem } from "./grounding";
import { OUTPUT_LIMITS } from "./output";

/** One grounded answer: what survived (null when nothing storable did) and why items were dropped. */
export type GroundedPass =
  | { kind: "cv_tailoring"; grounded: GroundedCv | null; reasons: DropReason[] }
  | { kind: "cover_letter"; grounded: GroundedCover | null; reasons: DropReason[] };

export type CorrectionReason = DropReason | "too_few_paragraphs" | "no_candidate_content";

/**
 * Why a correction call is worth making, or an empty list when the answer is good enough as it is.
 * A call takes about as long as the draft itself, so it is made only where it can change the
 * result: nothing survived, a letter has fewer than two paragraphs or none about the candidate's
 * skills and evidence, or a CV kept no bullet although the input has evidence to write one from. Measured on the tuning split (docs/ai-eval.md), it did
 * not help otherwise: a CV whose summary failed got a failing summary again, a CV without evidence
 * cannot get bullets, and a letter with a kept skill or evidence paragraph already says something.
 * The guidance names every reason seen.
 */
export function correctionReasons(
  pass: GroundedPass,
  input: {
    evidenceFacts: number;
    skillFacts: number;
    /** Whether a text names one of the candidate's own skills. */
    namesCandidateSkill: (text: string) => boolean;
  },
): CorrectionReason[] {
  const grounded = pass.grounded;
  const tooFewParagraphs =
    pass.kind === "cover_letter" &&
    grounded !== null &&
    "paragraphs" in grounded.content &&
    grounded.content.paragraphs.length < 2;
  // Kept text that names none of the candidate's skills: the role and the languages, nothing about
  // their work. Judged on the kept sentences, not the cites (a cited sentence may have been removed).
  const noCandidateContent =
    pass.kind === "cover_letter" &&
    grounded !== null &&
    "paragraphs" in grounded.content &&
    input.skillFacts > 0 &&
    !grounded.content.paragraphs.some((p) => input.namesCandidateSkill(p.text));
  const noBulletsFromEvidence =
    pass.kind === "cv_tailoring" &&
    grounded !== null &&
    "bullets" in grounded.content &&
    grounded.content.bullets.length === 0 &&
    grounded.itemsDropped > 0 &&
    input.evidenceFacts > 0;
  const worthIt =
    grounded === null || tooFewParagraphs || noCandidateContent || noBulletsFromEvidence;
  if (!worthIt) return [];
  const reasons: CorrectionReason[] = [...new Set(pass.reasons)];
  if (tooFewParagraphs) reasons.push("too_few_paragraphs");
  if (noCandidateContent) reasons.push("no_candidate_content");
  return reasons;
}

/**
 * Combines the first answer with the correction. Only items that passed grounding are used, so
 * the result is as strictly checked as either answer alone.
 *
 * - CV: the summary the model wrote, from the first answer if it passed, else from the correction;
 *   the candidate's own summary (`ownSummary`) only when neither passed. Then the bullets of the
 *   answer whose summary is used, followed by the other answer's new bullets, up to the limit.
 * - Cover letter: one whole letter, never a mix (paragraphs from two letters do not read as one):
 *   the one that names the candidate's skills, then more paragraphs, then fewer drops; a tie
 *   keeps the first.
 *
 * `corrected` is true when anything of the correction is in the result.
 */
export function combinePasses(
  first: GroundedPass,
  correction: GroundedPass,
  namesCandidateSkill: (text: string) => boolean = () => false,
): { pass: GroundedPass; corrected: boolean } {
  if (first.kind === "cv_tailoring" && correction.kind === "cv_tailoring") {
    // A model summary that passed beats the candidate's own one; a stored CV beats none.
    const rank = (pass: GroundedPass & { kind: "cv_tailoring" }) =>
      pass.grounded === null ? 0 : pass.grounded.ownSummary ? 1 : 2;
    const [base, other] =
      rank(correction) > rank(first) ? [correction, first] : [first, correction];
    if (base.grounded === null) return { pass: first, corrected: false };
    const bullets = [...base.grounded.content.bullets];
    const summaryText = base.grounded.content.summary.text;
    for (const bullet of other.grounded?.content.bullets ?? []) {
      if (bullets.length >= OUTPUT_LIMITS.bullets) break;
      // The same bullet written slightly differently, or already said by the summary, is skipped.
      if (bullets.some((b) => sameItem(b.text, bullet.text))) continue;
      if (sameItem(summaryText, bullet.text)) continue;
      bullets.push(bullet);
    }
    const added = bullets.length > base.grounded.content.bullets.length;
    return {
      pass: {
        kind: "cv_tailoring",
        grounded: { ...base.grounded, content: { ...base.grounded.content, bullets } },
        reasons: base.reasons,
      },
      corrected: base === correction || added,
    };
  }
  if (first.kind === "cover_letter" && correction.kind === "cover_letter") {
    // A letter that names the candidate's skills beats one that does not, then more paragraphs,
    // then fewer removed sentences.
    const rank = (pass: GroundedPass & { kind: "cover_letter" }) => {
      if (pass.grounded === null) return -Infinity;
      const { paragraphs } = pass.grounded.content;
      const substance = paragraphs.some((p) => namesCandidateSkill(p.text)) ? 10_000 : 0;
      return substance + paragraphs.length * 100 - pass.grounded.dropped;
    };
    return rank(correction) > rank(first)
      ? { pass: correction, corrected: true }
      : { pass: first, corrected: false };
  }
  return { pass: first, corrected: false };
}

/**
 * The prompt version stored with a draft: marked when the correction call contributed, when the CV
 * summary is the candidate's own, and when a letter paragraph was written from their own facts (at
 * most 50 characters, the column's limit).
 */
export function storedPromptVersion(
  base: string,
  corrected: boolean,
  ownSummary = false,
  ownParagraph = false,
): string {
  return `${base}${corrected ? "+correction" : ""}${ownSummary ? "+own-summary" : ""}${
    ownParagraph ? "+own-paragraph" : ""
  }`;
}
