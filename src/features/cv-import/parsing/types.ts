/** Why a file could not be turned into text. Shown to the user as a fixed message. */
export type ParseFailure =
  | "unsupported_file"
  | "password_protected"
  | "too_many_pages"
  | "too_much_text"
  | "no_text"
  | "unreadable_file";

export type ParseResult = { ok: true; text: string } | { ok: false; code: ParseFailure };
