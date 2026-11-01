/**
 * Acceptance criteria are checked against measured values. A value that could not be measured
 * is `not_evaluable`, and a criterion that needs a human is `manual`. Neither reads as a pass.
 */
export type CriterionStatus = "met" | "missed" | "not_evaluable" | "manual";

export type CriterionResult = {
  id: string;
  description: string;
  target: string;
  value: number | null;
  status: CriterionStatus;
};

export const atLeast = (value: number | null, target: number): CriterionStatus =>
  value === null ? "not_evaluable" : value >= target ? "met" : "missed";

export const atMost = (value: number | null, target: number): CriterionStatus =>
  value === null ? "not_evaluable" : value <= target ? "met" : "missed";

export const equalsZero = (value: number | null): CriterionStatus =>
  value === null ? "not_evaluable" : value === 0 ? "met" : "missed";
