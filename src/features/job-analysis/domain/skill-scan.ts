import { SCAN_TERMS } from "./skill-dictionary";

const escape = (term: string) => term.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");

/** One pattern per dictionary spelling, longest first (so "Node.js" is found before "node"). */
export const SKILL_PATTERNS = SCAN_TERMS.map((entry) => ({
  ...entry,
  // Not preceded or followed by letters, digits, "+" or "#": "Java" must not match "JavaScript".
  pattern: new RegExp(`(?<![\\p{L}\\p{N}_+#])${escape(entry.term)}(?![\\p{L}\\p{N}_+#])`, "iu"),
}));

/**
 * Canonical keys of the dictionary skills a text names, each once. A spelling that matched is
 * blanked out so a longer name is not also read as a shorter one. Used to check generated text
 * against what a candidate actually has; it only knows the starter dictionary.
 */
export function findSkillKeysInText(text: string): string[] {
  const keys = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    let rest = line;
    for (const { pattern, key } of SKILL_PATTERNS) {
      const match = pattern.exec(rest);
      if (!match) continue;
      keys.add(key);
      rest =
        rest.slice(0, match.index) +
        " ".repeat(match[0].length) +
        rest.slice(match.index + match[0].length);
    }
  }
  return [...keys];
}
