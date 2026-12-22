import { Worker } from "node:worker_threads";
import type { ParseResult } from "./types";

export type PdfLimits = {
  maxPages: number;
  maxChars: number;
  /** Wall clock for the whole parse; the thread is terminated when it runs out. */
  timeoutMs?: number;
  /** Heap limit of the parsing thread, in MB. */
  maxHeapMb?: number;
};

/**
 * PDF text in a separate thread with a heap limit and a wall clock, so a hostile PDF can exhaust
 * at most that thread: it is terminated and the file fails as `unreadable_file`. Only the worker
 * process calls this (ADR 0017); the web server never parses uploads.
 */
export function extractPdfText(bytes: Uint8Array, limits: PdfLimits): Promise<ParseResult> {
  const timeoutMs = limits.timeoutMs ?? 20_000;
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./pdf-text.worker.mjs", import.meta.url), {
      workerData: {
        bytes: new Uint8Array(bytes),
        maxPages: limits.maxPages,
        maxChars: limits.maxChars,
      },
      // pdf.js 6 has a larger startup heap on the worker runtime than earlier releases. Keep the
      // parser isolated and bounded, but leave enough headroom for valid PDFs to reach extraction.
      resourceLimits: { maxOldGenerationSizeMb: limits.maxHeapMb ?? 256 },
      stdout: true,
      stderr: true,
    });
    // pdf.js may print warnings about the document; they are content-derived and not logged.
    worker.stdout.resume();
    worker.stderr.resume();
    let settled = false;
    const finish = (result: ParseResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, code: "unreadable_file" }), timeoutMs);
    worker.once("message", (message: unknown) => finish(toResult(message)));
    worker.once("error", () => finish({ ok: false, code: "unreadable_file" }));
    worker.once("exit", () => finish({ ok: false, code: "unreadable_file" }));
  });
}

const PDF_CODES = ["password_protected", "too_many_pages", "too_much_text", "unreadable_file"];

/** The thread's message is checked like any other untrusted value. */
function toResult(message: unknown): ParseResult {
  if (typeof message !== "object" || message === null)
    return { ok: false, code: "unreadable_file" };
  const value = message as Record<string, unknown>;
  if (value.ok === true && typeof value.text === "string") return { ok: true, text: value.text };
  if (value.ok === false && typeof value.code === "string" && PDF_CODES.includes(value.code)) {
    return { ok: false, code: value.code as Exclude<ParseResult, { ok: true }>["code"] };
  }
  return { ok: false, code: "unreadable_file" };
}
