// Runs inside a worker thread with a heap limit (pdf.ts). Reads text from a PDF with Mozilla's
// pdf.js and nothing else: no rendering, no fonts, no eval, no scripts (ADR 0017). Plain
// JavaScript because it is loaded by `worker_threads` directly, outside the TypeScript toolchain.
import { parentPort, workerData } from "node:worker_threads";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const { bytes, maxPages, maxChars } = workerData;

async function run() {
  const task = getDocument({
    data: bytes,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    isOffscreenCanvasSupported: false,
    verbosity: 0,
  });
  let document;
  try {
    document = await task.promise;
  } catch (error) {
    const name = error && typeof error === "object" ? error.name : "";
    return {
      ok: false,
      code: name === "PasswordException" ? "password_protected" : "unreadable_file",
    };
  }
  try {
    if (document.numPages > maxPages) return { ok: false, code: "too_many_pages" };
    let text = "";
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (typeof item.str !== "string") continue;
        text += item.str;
        text += item.hasEOL ? "\n" : " ";
        if (text.length > maxChars) return { ok: false, code: "too_much_text" };
      }
      text += "\n";
      page.cleanup();
    }
    return { ok: true, text, pages: document.numPages };
  } catch {
    return { ok: false, code: "unreadable_file" };
  } finally {
    // Cleanup must never replace the result; the thread is terminated afterwards anyway. In
    // pdf.js 6 the loading task owns the document's resources.
    try {
      await task.destroy();
    } catch {
      // ignored
    }
  }
}

run().then(
  (result) => parentPort.postMessage(result),
  () => parentPort.postMessage({ ok: false, code: "unreadable_file" }),
);
