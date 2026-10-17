import type { ZodIssue } from "zod";

const text = (formData: FormData, key: string): string => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/** Named fields only: nothing else in the form (an owner id, say) is ever forwarded. */
export function readNoteForm(formData: FormData) {
  return { body: text(formData, "body") };
}

export function readDatesForm(formData: FormData) {
  return { appliedOn: text(formData, "appliedOn"), followUpOn: text(formData, "followUpOn") };
}

export function toFieldErrors(issues: readonly ZodIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = typeof issue.path[0] === "string" ? issue.path[0] : "form";
    errors[field] ??= issue.message;
  }
  return errors;
}

/** State of the "add note" form. The text is echoed back only when adding failed. */
export type NoteFormState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; body: string; message: string };

/** State of the dates form. */
export type DatesFormState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | {
      status: "error";
      values: { appliedOn: string; followUpOn: string };
      fieldErrors: Record<string, string>;
    };
