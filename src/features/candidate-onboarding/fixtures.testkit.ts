import type { EvidenceSource } from "./evidence";

export const SYNTHETIC_USER_ID = "synthetic-user-1";
export const SYNTHETIC_SESSION_ID = "00000000-0000-4000-8000-000000000001";
export const SYNTHETIC_MESSAGE_ID = "00000000-0000-4000-8000-000000000002";

export const SYNTHETIC_USER_MESSAGE =
  "I worked as a backend engineer at Northstar for three years and built TypeScript services.";

export const SYNTHETIC_EVIDENCE_SOURCES: readonly EvidenceSource[] = [
  { messageId: SYNTHETIC_MESSAGE_ID, content: SYNTHETIC_USER_MESSAGE },
];

export const SYNTHETIC_REVIEW_RESPONSE = {
  kind: "review" as const,
  facts: [
    {
      kind: "experience" as const,
      value: {
        title: "Backend engineer",
        organisation: "Northstar",
        startMonth: "2021-01",
        endMonth: "2024-01",
      },
      evidence: {
        messageId: SYNTHETIC_MESSAGE_ID,
        quote: "worked as a backend engineer at Northstar for three years",
      },
    },
  ],
  suggestions: [],
  clarificationQuestions: [],
  nextAction: "review" as const,
};
