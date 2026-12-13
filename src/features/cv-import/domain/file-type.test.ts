import { describe, expect, it } from "vitest";
import { makeDocx, makePdf } from "../fixtures.testkit";
import { checkUploadedFile, displayFileName } from "./file-type";

const pdf = makePdf([["A CV"]]);
const docx = makeDocx(["A CV"]);
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("checkUploadedFile", () => {
  it("accepts a PDF or DOCX whose name, type and first bytes agree", () => {
    expect(
      checkUploadedFile({ fileName: "cv.pdf", declaredType: "application/pdf", bytes: pdf }),
    ).toMatchObject({
      ok: true,
      kind: "pdf",
    });
    expect(
      checkUploadedFile({ fileName: "CV.DOCX", declaredType: DOCX_TYPE, bytes: docx }),
    ).toMatchObject({
      ok: true,
      kind: "docx",
    });
    // A browser that does not know the type sends none.
    expect(checkUploadedFile({ fileName: "cv.pdf", declaredType: "", bytes: pdf }).ok).toBe(true);
  });

  it("refuses disagreement, other types, empty and oversized files", () => {
    const refused = [
      { fileName: "cv.pdf", declaredType: "application/pdf", bytes: docx },
      { fileName: "cv.docx", declaredType: DOCX_TYPE, bytes: pdf },
      { fileName: "cv.pdf", declaredType: "text/html", bytes: pdf },
      { fileName: "cv.doc", declaredType: "application/msword", bytes: docx },
      { fileName: "cv.pdf.exe", declaredType: "application/pdf", bytes: pdf },
      { fileName: "cv.html", declaredType: "text/html", bytes: new TextEncoder().encode("<html>") },
    ];
    for (const input of refused) {
      expect(checkUploadedFile(input), input.fileName).toEqual({
        ok: false,
        code: "unsupported_file",
      });
    }
    expect(
      checkUploadedFile({ fileName: "cv.pdf", declaredType: "", bytes: new Uint8Array() }),
    ).toEqual({
      ok: false,
      code: "empty_file",
    });
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(pdf.subarray(0, 5));
    expect(checkUploadedFile({ fileName: "cv.pdf", declaredType: "", bytes: big })).toEqual({
      ok: false,
      code: "too_large",
    });
  });
});

describe("displayFileName", () => {
  it("keeps a safe display name only", () => {
    expect(displayFileName("C:\\Users\\me\\My CV.pdf")).toBe("My CV.pdf");
    expect(displayFileName("../../etc/passwd")).toBe("passwd");
    expect(displayFileName("cv\u202egnp.pdf")).toBe("cvgnp.pdf");
    expect(displayFileName("\u0000")).toBe("CV");
    expect(displayFileName("x".repeat(500))).toHaveLength(200);
  });
});
