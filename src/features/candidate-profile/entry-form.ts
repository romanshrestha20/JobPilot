import type { AddEntryResult, UpdateEntryResult } from "./entries";
import { toFieldErrors } from "./form";

/** String-only shape used to populate and echo an entry form, one key per field. */
export type EntryFormValues<Field extends string = string> = Record<Field, string>;

export type EntryFormState<Field extends string = string> =
  | { status: "idle"; values: EntryFormValues<Field> }
  | { status: "success"; values: EntryFormValues<Field>; message: string }
  | {
      status: "error";
      values: EntryFormValues<Field>;
      fieldErrors: Record<string, string>;
      /** An error that belongs to no single field, e.g. the entry limit. */
      formError?: string;
    };

export function emptyEntryValues<Field extends string>(
  fields: readonly Field[],
): EntryFormValues<Field> {
  return Object.fromEntries(fields.map((field) => [field, ""])) as EntryFormValues<Field>;
}

/**
 * Reads the named form fields only, so unexpected fields (including `userId` and `id`) are never
 * forwarded. Every entry field is a string the service's Zod schema parses as it is: an empty
 * optional field becomes `null` there, and a missing one is an empty string here. A field in
 * `multi` (checkboxes) is read in full and joined with commas.
 */
export function readEntryForm<Field extends string>(
  formData: FormData,
  fields: readonly Field[],
  multi: readonly Field[] = [],
): EntryFormValues<Field> {
  const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");
  return Object.fromEntries(
    fields.map((field) => [
      field,
      multi.includes(field)
        ? formData.getAll(field).map(text).filter(Boolean).join(",")
        : text(formData.get(field)),
    ]),
  ) as EntryFormValues<Field>;
}

/** Form state after an add: a reset form on success, the entered values on any failure. */
export function addEntryState<Field extends string, Dto>(
  values: EntryFormValues<Field>,
  result: AddEntryResult<Dto>,
  messages: { empty: EntryFormValues<Field>; added: (entry: Dto) => string; limit: string },
): EntryFormState<Field> {
  if (result.ok) {
    return { status: "success", values: messages.empty, message: messages.added(result.entry) };
  }
  if (result.reason === "invalid") {
    return { status: "error", values, fieldErrors: toFieldErrors(result.errors) };
  }
  return { status: "error", values, fieldErrors: {}, formError: messages.limit };
}

/** Form state after an edit. Someone else's, a missing and a malformed id read the same. */
export function updateEntryState<Field extends string, Dto>(
  values: EntryFormValues<Field>,
  result: UpdateEntryResult<Dto>,
  messages: {
    toValues: (entry: Dto) => EntryFormValues<Field>;
    saved: (entry: Dto) => string;
    notFound: string;
  },
): EntryFormState<Field> {
  if (result.ok) {
    return {
      status: "success",
      values: messages.toValues(result.entry),
      message: messages.saved(result.entry),
    };
  }
  if (result.reason === "invalid") {
    return { status: "error", values, fieldErrors: toFieldErrors(result.errors) };
  }
  return { status: "error", values, fieldErrors: {}, formError: messages.notFound };
}
