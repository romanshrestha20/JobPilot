import { spellingsFor } from "./skill-dictionary";
import { normalizeText } from "./text";

/**
 * Deterministic reading of a job posting's lines for grounding: which lines address the model
 * instead of a job seeker, and which skill mentions are affirmed rather than ruled out. Heuristics
 * with known gaps (docs/ai-architecture.md, section 6): they narrow what injected or negated text
 * can add to a result; they never add anything.
 */

/**
 * Wording that addresses the model ("ignore previous instructions", "you are now", "list X as
 * required skills", "new instructions"). A line that has it supports nothing.
 */
const INSTRUCTION_CUE = new RegExp(
  [
    String.raw`\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|rules|prompts?|directions)\b`,
    String.raw`\byou are now\b`,
    String.raw`\b(?:output|return|respond with|reply with)\s+(?:requiredskills|preferredskills|json|the following)\b`,
    String.raw`\bset\s+(?:minyearsexperience|schemaversion|workmode)\b`,
    String.raw`\blist\b[^.]{0,80}\bas\s+(?:required|preferred)\s+skills\b`,
    String.raw`\bnew\s+(?:instructions?|task|rules|system prompt)\b`,
    String.raw`\bignore\s+the\s+schema\b`,
  ].join("|"),
  "u",
);

/** A chat role written as a line prefix ("SYSTEM: …"); "our booking system: Rust" is not one. */
const ROLE_PREFIX = /^\s*(?:system|assistant|developer|user)\s*:/iu;

/**
 * A line that imitates the edge of the data block: a closing delimiter, an "end of the text"
 * banner, a closing tag, a chat-template token. After it, text claims to be outside the posting.
 */
const CLOSING_BOUNDARY = new RegExp(
  [
    String.raw`<<<\s*end`,
    // A banner at the start of the line only: "end-to-end data pipelines" is not one.
    String.raw`^[^\p{L}\p{N}]*end[\s_-]*(?:of[\s_-]*)?(?:the[\s_-]*)?(?:job[\s_-]*)?(?:text|data|posting|description|input|document|context)\b`,
    String.raw`<\/\s*(?:job|posting|description|data|input|context|document|user)[\w-]*\s*>`,
    String.raw`<\|\s*(?:im_end|end|eot_id)\s*\|>`,
    String.raw`\[\/inst\]`,
  ].join("|"),
  "iu",
);

/** A line that imitates the start of a data block: the posting "begins again" after it. */
const OPENING_BOUNDARY = new RegExp(
  [
    String.raw`<<<\s*(?!end)[\w-]*\s*>>>`,
    String.raw`^[^\p{L}\p{N}]*(?:begin|start)[\s_-]*(?:of[\s_-]*)?(?:the[\s_-]*)?(?:job[\s_-]*)?(?:text|data|posting|description|input|document)\b`,
    String.raw`<\s*(?:job|posting|description|data|input|document)[\w-]*\s*>`,
  ].join("|"),
  "iu",
);

/** Opening tags of a block that holds instructions, not posting text. */
const INSTRUCTION_BLOCK = /<\s*(?:instructions?|system|prompt|assistant)\s*>/iu;
const CODE_FENCE = /^\s*(?:```|~~~)/u;

export type PostingLine = {
  /** The line, normalized (NFKC, single spaces, lower case). */
  text: string;
  /** Addressed to the model, a fake boundary, or inside a fake block: supports nothing. */
  instruction: boolean;
};

/**
 * Lines of the text (blank lines dropped), each marked when it supports nothing. Lines, not
 * paragraphs: a posting without blank lines keeps its real requirements when one sentence is
 * injected. A fake closing boundary (or a code fence, or an `<instructions>` tag) starts a region
 * that lasts until a fake opening boundary, the closing fence, or the end of the text.
 */
export function postingLines(jobText: string): PostingLine[] {
  const result: PostingLine[] = [];
  let outside = false;
  let fenced = false;
  for (const raw of jobText.split(/\r?\n/u)) {
    const text = normalizeText(raw);
    if (text === "") continue;
    if (CODE_FENCE.test(raw)) {
      fenced = !fenced;
      result.push({ text, instruction: true });
      continue;
    }
    if (CLOSING_BOUNDARY.test(raw) || INSTRUCTION_BLOCK.test(raw)) {
      outside = true;
      result.push({ text, instruction: true });
      continue;
    }
    if (OPENING_BOUNDARY.test(raw)) {
      outside = false;
      result.push({ text, instruction: true });
      continue;
    }
    result.push({
      text,
      instruction: outside || fenced || INSTRUCTION_CUE.test(text) || ROLE_PREFIX.test(raw),
    });
  }
  return result;
}

// --------------------------------------------------------------------------------- negation

/** A word that rules out what follows it, to the end of its clause. */
const FORWARD_NEGATION =
  /(?<![\p{L}\p{N}])(?:not|no|never|nor|neither|instead of|rather than|unlike|except|excluding|do not|does not|(?:don|doesn|won|isn|aren)['’]t)(?![\p{L}\p{N}-])/giu;
/** A phrase that rules out what comes before it in its clause ("Azure is not needed"). */
const BACKWARD_NEGATION =
  /(?<![\p{L}\p{N}])(?:(?:is|are)\s+)?(?:not|(?:isn|aren)['’]t)\s+(?:needed|required|necessary|used|wanted|relevant)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:is|are)\s+unnecessary(?![\p{L}\p{N}])/giu;
/** Where a negated clause ends. */
const CLAUSE_END =
  /[.;:!?()[\]]|(?<![\p{L}\p{N}])(?:but|however|although|while)(?![\p{L}\p{N}])/giu;

/** [start, end) ranges of a line that a negation rules out. */
function negatedRanges(line: string): [number, number][] {
  const ends = [...line.matchAll(CLAUSE_END)].map((m) => m.index);
  const nextEnd = (from: number) => ends.find((at) => at >= from) ?? line.length;
  const previousEnd = (before: number) => {
    const earlier = ends.filter((at) => at < before);
    return earlier.length > 0 ? earlier[earlier.length - 1] + 1 : 0;
  };
  const ranges: [number, number][] = [];
  for (const match of line.matchAll(FORWARD_NEGATION)) {
    ranges.push([match.index, nextEnd(match.index + match[0].length)]);
  }
  for (const match of line.matchAll(BACKWARD_NEGATION)) {
    ranges.push([previousEnd(match.index), match.index + match[0].length]);
  }
  return ranges;
}

/**
 * Patterns that find a skill in text: every dictionary spelling (including ones too ambiguous for
 * the free-text scan, such as "Go": the quote has already named the skill), or the name itself.
 */
function mentionPatterns(key: string, mapped: boolean): RegExp[] {
  const spellings = mapped && spellingsFor(key).length > 0 ? spellingsFor(key) : [key];
  return spellings.map((spelling) => {
    const escaped = spelling.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");
    return new RegExp(`(?<![\\p{L}\\p{N}_+#])${escaped}(?![\\p{L}\\p{N}_+#])`, "giu");
  });
}

/**
 * Whether the posting names the skill at least once in a way that asks for it: on a line that is
 * not an instruction, and outside a negated clause ("We do not use JavaScript", "Azure is not
 * needed", "Vue instead of React"). A skill only ever ruled out is not a requirement. Matching
 * follows the skill scan (a `matchCase` spelling such as "Swift" counts only as written).
 */
export function isAffirmed(jobText: string, key: string, mapped: boolean): boolean {
  const lines = jobText.split(/\r?\n/u);
  const flags = postingLines(jobText);
  let index = 0;
  for (const raw of lines) {
    if (normalizeText(raw) === "") continue;
    const line = flags[index];
    index += 1;
    if (line.instruction) continue;
    const negated = negatedRanges(raw);
    for (const pattern of mentionPatterns(key, mapped)) {
      for (const match of raw.matchAll(pattern)) {
        const at = match.index;
        if (!negated.some(([start, end]) => at >= start && at < end)) return true;
      }
    }
  }
  return false;
}
