import { describe, expect, it } from "vitest";
import { IDS, findSkillKeys, goodCover, goodCv, makeSource } from "../draft-fixtures.testkit";
import {
  type GroundedPass,
  combinePasses,
  correctionReasons,
  storedPromptVersion,
} from "./correction";
import { type DropReason, buildGroundingContext, groundCover, groundCv } from "./grounding";
import { buildModelInput } from "./model-input";
import type { CoverOutput, CvOutput } from "./output";

const source = makeSource();
const ctx = buildGroundingContext(buildModelInput(source), source, findSkillKeys);

const cvPass = (output: CvOutput): GroundedPass => {
  const reasons: DropReason[] = [];
  return { kind: "cv_tailoring", grounded: groundCv(output, ctx, source, reasons), reasons };
};
const coverPass = (output: CoverOutput): GroundedPass => {
  const reasons: DropReason[] = [];
  const grounded = groundCover(output, ctx, source.job.company, reasons);
  return { kind: "cover_letter", grounded, reasons };
};

describe("correctionReasons", () => {
  const namesCandidateSkill = (text: string) =>
    findSkillKeys(text).some((key) => ctx.candidateSkillKeys.has(key));
  const withEvidence = { evidenceFacts: 2, skillFacts: 3, namesCandidateSkill };

  it("asks for nothing when the answer kept everything", () => {
    expect(correctionReasons(cvPass(goodCv), withEvidence)).toEqual([]);
    expect(correctionReasons(coverPass(goodCover), withEvidence)).toEqual([]);
  });

  it("does not spend a call on a sentence removed from an item that was kept", () => {
    const pass = coverPass({
      ...goodCover,
      paragraphs: [
        {
          text: `${goodCover.paragraphs[0].text} I led a team of forty.`,
          cites: goodCover.paragraphs[0].cites,
        },
        ...goodCover.paragraphs.slice(1),
      ],
    });
    expect(pass.grounded?.dropped).toBe(1);
    expect(correctionReasons(pass, withEvidence)).toEqual([]);
  });

  it("does not ask where a correction did not help on tuning: kept bullets, own summary", () => {
    const lostOneBullet = cvPass({
      ...goodCv,
      bullets: [
        ...goodCv.bullets,
        { text: "Increased revenue by 30%.", cites: [IDS.typescriptEvidence] },
      ],
    });
    expect(correctionReasons(lostOneBullet, withEvidence)).toEqual([]);
    const ownSummary = cvPass({
      ...goodCv,
      summary: { text: "Backend engineer who led a team.", cites: ["headline"] },
    });
    expect(ownSummary.kind === "cv_tailoring" && ownSummary.grounded?.ownSummary).toBe(true);
    expect(correctionReasons(ownSummary, withEvidence)).toEqual([]);
  });

  it("asks when a CV kept no bullet although there is evidence, or a letter is short", () => {
    const noBullets = cvPass({
      ...goodCv,
      bullets: [{ text: "Increased revenue by 30%.", cites: [IDS.typescriptEvidence] }],
    });
    expect(correctionReasons(noBullets, withEvidence)).toContain("unsupported_claim");
    // Without evidence facts no bullet can be written, so another call would be wasted.
    expect(correctionReasons(noBullets, { ...withEvidence, evidenceFacts: 0 })).toEqual([]);

    const short = coverPass({ ...goodCover, paragraphs: [goodCover.paragraphs[0]] });
    expect(correctionReasons(short, withEvidence)).toEqual(["too_few_paragraphs"]);
  });

  it("asks when a letter kept only the role and the languages, judged on the kept text", () => {
    const hollow = coverPass({
      ...goodCover,
      paragraphs: [
        {
          text: "I am applying for the Senior Backend Engineer role at Acme Oy.",
          cites: ["headline"],
        },
        { text: "I won an award for my TypeScript work.", cites: [IDS.typescriptEvidence] },
      ],
    });
    expect(hollow.grounded?.content).toMatchObject({ paragraphs: [{ cites: ["headline"] }] });
    // A paragraph that cites evidence but whose evidence sentence was removed is still hollow.
    const removedSentence = coverPass({
      ...goodCover,
      paragraphs: [
        {
          text: "I am applying for the Senior Backend Engineer role at Acme Oy. I won three awards for TypeScript.",
          cites: ["headline", IDS.typescriptEvidence],
        },
        { text: "I hold a PhD in PostgreSQL.", cites: [IDS.postgresEvidence] },
      ],
    });
    expect(removedSentence.grounded).not.toBeNull();
    expect(correctionReasons(removedSentence, withEvidence)).toContain("no_candidate_content");
    const reasons = correctionReasons(hollow, withEvidence);
    expect(reasons).toContain("no_candidate_content");
    expect(
      correctionReasons(hollow, { ...withEvidence, evidenceFacts: 0, skillFacts: 0 }),
    ).not.toContain("no_candidate_content");
  });

  it("asks when nothing survived", () => {
    const nothing = coverPass({
      schemaVersion: 1,
      paragraphs: [
        { text: "I ran the engineering team.", cites: ["headline"] },
        { text: "I won an award.", cites: ["headline"] },
      ],
    });
    expect(nothing.grounded).toBeNull();
    expect(correctionReasons(nothing, withEvidence)).toContain("unsupported_claim");
  });
});

describe("combinePasses", () => {
  it("prefers a summary the model wrote over the candidate's own, and adds only new bullets", () => {
    const first = cvPass({
      ...goodCv,
      summary: { text: "Backend engineer who led a team.", cites: ["headline"] },
    });
    const second = cvPass({
      ...goodCv,
      // The first answer's bullet again, in other casing and with a trailing word changed.
      bullets: [{ ...goodCv.bullets[0], text: goodCv.bullets[0].text.toUpperCase() }],
    });
    const { pass, corrected } = combinePasses(first, second);
    expect(corrected).toBe(true);
    expect(pass.kind === "cv_tailoring" && pass.grounded?.ownSummary).toBe(false);
    expect(pass.grounded?.content).toMatchObject({ summary: { text: goodCv.summary.text } });
    const bullets = (pass.grounded!.content as { bullets: unknown[] }).bullets;
    expect(bullets).toHaveLength(goodCv.bullets.length);
  });

  it("prefers a letter about the candidate's skills over a longer one that is not", () => {
    const names = (text: string) =>
      findSkillKeys(text).some((key) => ctx.candidateSkillKeys.has(key));
    const hollow = coverPass({
      schemaVersion: 1,
      paragraphs: [
        { text: "I am applying for the role. I am a backend engineer.", cites: ["headline"] },
        { text: "I have 6 years of professional experience.", cites: ["years"] },
        { text: "I speak English and Finnish.", cites: ["language:1", "language:2"] },
      ],
    });
    const kept = hollow.grounded?.content as { paragraphs: unknown[] } | undefined;
    expect(kept?.paragraphs.length).toBeGreaterThan(goodCover.paragraphs.length);
    const real = coverPass(goodCover);
    expect(combinePasses(hollow, real, names)).toMatchObject({ pass: real, corrected: true });
  });

  it("keeps one whole letter, never a mix, and the first on a tie", () => {
    const full = coverPass(goodCover);
    const short = coverPass({ ...goodCover, paragraphs: [goodCover.paragraphs[0]] });
    expect(combinePasses(short, full)).toMatchObject({ pass: full, corrected: true });
    expect(combinePasses(full, short)).toMatchObject({ pass: full, corrected: false });
    expect(combinePasses(full, coverPass(goodCover))).toMatchObject({
      pass: full,
      corrected: false,
    });
  });
});

describe("storedPromptVersion", () => {
  it("marks the correction and the own summary, within the column's 50 characters", () => {
    expect(storedPromptVersion("draft-cv-tailoring.v5", false)).toBe("draft-cv-tailoring.v5");
    const both = storedPromptVersion("draft-cv-tailoring.v5", true, true);
    expect(both).toBe("draft-cv-tailoring.v5+correction+own-summary");
    expect(both.length).toBeLessThanOrEqual(50);
    const letter = storedPromptVersion("draft-cover-letter.v5", true, false, true);
    expect(letter).toBe("draft-cover-letter.v5+correction+own-paragraph");
    expect(letter.length).toBeLessThanOrEqual(50);
  });
});
