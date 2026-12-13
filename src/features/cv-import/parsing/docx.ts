import { inflateRawSync } from "node:zlib";
import type { ParseResult } from "./types";

export type DocxLimits = {
  maxChars: number;
  /** Most entries the archive may list (a DOCX has a few dozen). */
  maxEntries?: number;
  /** Largest inflated `word/document.xml`, in bytes. */
  maxDocumentBytes?: number;
};

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

type Entry = {
  name: string;
  method: number;
  encrypted: boolean;
  compressedSize: number;
  size: number;
  localOffset: number;
};

/**
 * Text of a DOCX file, read with a small ZIP reader written for this purpose (ADR 0017) rather
 * than a general archive library: it reads the central directory only, refuses ZIP64, encrypted
 * entries and archives with too many entries, inflates a single entry (`word/document.xml`) with
 * a hard output cap, and never writes anything to disk. The XML is reduced to text by a tokenizer
 * that ignores markup and never resolves entities beyond the five predefined ones and numeric
 * references; a document type declaration is refused outright.
 */
export function extractDocxText(input: Uint8Array, limits: DocxLimits): ParseResult {
  const maxEntries = limits.maxEntries ?? 200;
  const maxDocumentBytes = limits.maxDocumentBytes ?? 5 * 1024 * 1024;
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);

  const entries = readCentralDirectory(bytes, maxEntries);
  if (entries === "encrypted") return { ok: false, code: "password_protected" };
  if (!entries) return { ok: false, code: "unreadable_file" };
  const names = new Set(entries.map((entry) => entry.name));
  if (!names.has("[Content_Types].xml") || !names.has("word/document.xml")) {
    return { ok: false, code: "unsupported_file" };
  }
  const document = entries.find((entry) => entry.name === "word/document.xml") as Entry;
  if (document.size > maxDocumentBytes) return { ok: false, code: "unreadable_file" };

  const xml = readEntry(bytes, document, maxDocumentBytes);
  if (xml === null) return { ok: false, code: "unreadable_file" };
  const text = wordXmlToText(xml);
  if (text === null) return { ok: false, code: "unreadable_file" };
  if (text.length > limits.maxChars) return { ok: false, code: "too_much_text" };
  return { ok: true, text };
}

function readCentralDirectory(bytes: Buffer, maxEntries: number): Entry[] | "encrypted" | null {
  // The end record is in the last 22 bytes plus an optional comment of up to 65 535 bytes.
  const searchFrom = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let i = bytes.length - 22; i >= searchFrom; i -= 1) {
    if (bytes.readUInt32LE(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = bytes.readUInt16LE(end + 10);
  const directorySize = bytes.readUInt32LE(end + 12);
  const directoryOffset = bytes.readUInt32LE(end + 16);
  // 0xFFFF / 0xFFFFFFFF mark ZIP64, which a CV never needs.
  if (count === 0xffff || directoryOffset === 0xffffffff || count > maxEntries) return null;
  if (directoryOffset + directorySize > end) return null;

  const entries: Entry[] = [];
  let at = directoryOffset;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== CENTRAL) return null;
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const compressedSize = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const localOffset = bytes.readUInt32LE(at + 42);
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      return null;
    }
    const name = bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if ((flags & 1) === 1) return "encrypted";
    entries.push({ name, method, encrypted: false, compressedSize, size, localOffset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readEntry(bytes: Buffer, entry: Entry, maxBytes: number): string | null {
  const at = entry.localOffset;
  if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== LOCAL) return null;
  const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) return null;
  try {
    if (entry.method === 0) return entry.size <= maxBytes ? data.toString("utf8") : null;
    if (entry.method !== 8) return null;
    // The cap holds whatever the header claims: a zip bomb stops at `maxBytes`.
    return inflateRawSync(data, { maxOutputLength: maxBytes }).toString("utf8");
  } catch {
    return null;
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/g, (whole, ref: string) => {
    if (ref.startsWith("#")) {
      const code =
        ref[1] === "x" ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return NAMED[ref] ?? whole;
  });
}

/**
 * WordprocessingML to plain text: the content of `w:t` runs, a tab for `w:tab`, a line break for
 * `w:br`/`w:cr` and the end of each paragraph. Null for anything with a DOCTYPE (entity tricks).
 */
export function wordXmlToText(xml: string): string | null {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  let text = "";
  let inText = false;
  const token = /<(\/?)([A-Za-z][\w.:-]*)([^>]*)>|([^<]+)/g;
  for (const match of xml.matchAll(token)) {
    const [, closing, name, rest, chars] = match;
    if (chars !== undefined) {
      if (inText) text += decodeEntities(chars);
      continue;
    }
    const selfClosing = rest.trimEnd().endsWith("/");
    if (name === "w:t") inText = !closing && !selfClosing;
    else if (name === "w:tab" && !closing) text += "\t";
    else if ((name === "w:br" || name === "w:cr") && !closing) text += "\n";
    else if (name === "w:p" && (closing || selfClosing)) text += "\n";
  }
  return text;
}
