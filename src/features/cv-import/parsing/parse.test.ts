import { describe, expect, it } from "vitest";
import { SAMPLE_CV_LINES, makeDocx, makePdf, makeZip } from "../fixtures.testkit";
import { extractDocxText, wordXmlToText } from "./docx";
import { normaliseCvText, parseCvFile } from "./parse";

const limits = { maxPages: 10, maxChars: 20_000 };

describe("parseCvFile: PDF (pdf.js in a worker thread)", () => {
  it("reads the text of every page", async () => {
    const result = await parseCvFile("pdf", makePdf([SAMPLE_CV_LINES, ["Page two line"]]), limits);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toContain("Senior Backend Engineer at Acme Payments, 2021-03 to present");
    expect(result.text).toContain("Page two line");
  });

  it("refuses too many pages and too much text, and fails broken files safely", async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => [`Page ${i} of a long CV with words`]);
    expect(await parseCvFile("pdf", makePdf(eleven), limits)).toEqual({
      ok: false,
      code: "too_many_pages",
    });
    const long = makePdf([Array.from({ length: 50 }, () => "x".repeat(80))]);
    expect(await parseCvFile("pdf", long, { maxPages: 10, maxChars: 1000 })).toEqual({
      ok: false,
      code: "too_much_text",
    });
    const garbage = new TextEncoder().encode("%PDF-1.7\nthis is not really a pdf at all");
    expect(await parseCvFile("pdf", garbage, limits)).toEqual({
      ok: false,
      code: "unreadable_file",
    });
  }, 30_000);

  it("calls a PDF with no text 'no_text' (no OCR)", async () => {
    expect(await parseCvFile("pdf", makePdf([[]]), limits)).toEqual({ ok: false, code: "no_text" });
  });
});

describe("parseCvFile: DOCX (bounded ZIP reader)", () => {
  it("reads paragraphs, tabs, breaks and entities", async () => {
    const result = await parseCvFile("docx", makeDocx(SAMPLE_CV_LINES), limits);
    expect(result.ok && result.text.split("\n")).toEqual(SAMPLE_CV_LINES);
    expect(
      wordXmlToText(
        "<w:p><w:r><w:t>R&amp;D &lt;lead&gt;</w:t><w:tab/><w:t>&#x263A;</w:t><w:br/><w:t>next</w:t></w:r></w:p>",
      ),
    ).toBe("R&D <lead>\t☺\nnext\n");
  });

  it("refuses entity declarations (no XXE, no entity expansion)", () => {
    const xml =
      '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY lol "lol">]><w:document><w:body><w:p><w:r><w:t>&lol;</w:t></w:r></w:p></w:body></w:document>';
    expect(extractDocxText(makeDocx([], { documentXml: xml }), limits)).toEqual({
      ok: false,
      code: "unreadable_file",
    });
  });

  it("stops a zip bomb at the inflation cap", () => {
    const bomb = makeDocx([], {
      documentXml: `<w:document><w:body><w:p><w:r><w:t>${"A".repeat(6 * 1024 * 1024)}</w:t></w:r></w:p></w:body></w:document>`,
    });
    expect(bomb.byteLength).toBeLessThan(100_000);
    expect(extractDocxText(bomb, { maxChars: 20_000, maxDocumentBytes: 5 * 1024 * 1024 })).toEqual({
      ok: false,
      code: "unreadable_file",
    });
  });

  it("refuses encrypted entries, non-DOCX archives, too many entries and broken archives", () => {
    expect(
      extractDocxText(
        makeZip([{ name: "word/document.xml", data: "x" }], { encryptedFlag: true }),
        limits,
      ),
    ).toEqual({ ok: false, code: "password_protected" });
    expect(extractDocxText(makeZip([{ name: "readme.txt", data: "hello" }]), limits)).toEqual({
      ok: false,
      code: "unsupported_file",
    });
    const many = makeZip(Array.from({ length: 201 }, (_, i) => ({ name: `f${i}`, data: "x" })));
    expect(extractDocxText(many, limits)).toEqual({ ok: false, code: "unreadable_file" });
    const truncated = makeDocx(SAMPLE_CV_LINES).subarray(0, 200);
    expect(extractDocxText(truncated, limits)).toEqual({ ok: false, code: "unreadable_file" });
  });
});

describe("normaliseCvText", () => {
  it("removes control characters and soft hyphens and folds compatibility forms", () => {
    expect(normaliseCvText("ﬁle\u0000 de­vops  \n\n\n\nnext\u0007")).toBe("file  devops\n\nnext");
  });
});
