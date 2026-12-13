const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  hellip: "…",
  bull: "•",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code =
        ref[1] === "x" || ref[1] === "X"
          ? Number.parseInt(ref.slice(2), 16)
          : Number.parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff && code !== 0 ? String.fromCodePoint(code) : "";
    }
    return NAMED[ref.toLowerCase()] ?? whole;
  });
}

const BLOCK =
  /<\/?(p|div|br|li|ul|ol|h[1-6]|tr|section|article|header|footer|blockquote)\b[^>]*>/gi;

/**
 * Plain text from an untrusted HTML fragment (ADR 0018, decision 4). Nothing is rendered or parsed
 * as a document: scripts, styles and comments are removed with their content, block tags become
 * line breaks, list items get a bullet, every other tag is dropped, and entities are decoded last
 * (so decoded text can never become a tag). The result is plain text for a textarea.
 */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(BLOCK, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/</g, "");
  return (
    decodeEntities(text)
      .replace(/[^\S\n]+/g, " ")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      // List items sit on consecutive lines, without the blank line a closing tag leaves.
      .replace(/\n+(?=• )/g, "\n")
      .trim()
  );
}
