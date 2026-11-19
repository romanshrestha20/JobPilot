import { SCAN_TERMS } from "./skill-dictionary";

const escape = (term: string) => term.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");

/** One pattern per dictionary spelling, longest first (so "Node.js" is found before "node"). */
export const SKILL_PATTERNS = SCAN_TERMS.map((entry) => {
  // Not preceded or followed by letters, digits, "+" or "#": "Java" must not match "JavaScript".
  const source = `(?<![\\p{L}\\p{N}_+#])${escape(entry.term)}(?![\\p{L}\\p{N}_+#])`;
  // An ordinary-word spelling ("REST", "Swift") counts only as written: "the rest of" is prose.
  const flags = entry.matchCase ? "u" : "iu";
  return {
    ...entry,
    pattern: new RegExp(source, flags),
    everywhere: new RegExp(source, `g${flags}`),
  };
});

/**
 * Blanks EVERY occurrence of a matched spelling, not just the first: otherwise a second
 * "Node.js" in the same line is read again as "node" and then ".js" as JavaScript.
 */
export function blankMatches(text: string, everywhere: RegExp): string {
  return text.replace(everywhere, (match) => " ".repeat(match.length));
}

/**
 * Canonical keys of the dictionary skills a text names, each once. A spelling that matched is
 * blanked out so a longer name is not also read as a shorter one. Used to check generated text
 * against what a candidate actually has; it only knows the starter dictionary.
 */
export function findSkillKeysInText(text: string): string[] {
  const keys = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    let rest = line;
    for (const { pattern, everywhere, key } of SKILL_PATTERNS) {
      if (!pattern.test(rest)) continue;
      keys.add(key);
      rest = blankMatches(rest, everywhere);
    }
  }
  return [...keys];
}

/**
 * How often each dictionary skill is named in a text, most named first (ties in order of first
 * mention). Same matching rules as `findSkillKeysInText`, so a longer name is never also counted
 * as a shorter one. Deterministic; this is what the analysis calls "keywords".
 */
export function countSkillMentions(text: string): { key: string; name: string; count: number }[] {
  const counts = new Map<string, { key: string; name: string; count: number; first: number }>();
  let offset = 0;
  for (const line of text.split(/\r?\n/u)) {
    let rest = line;
    for (const { pattern, everywhere, key, name } of SKILL_PATTERNS) {
      const match = pattern.exec(rest);
      if (!match) continue;
      const found = rest.match(everywhere)?.length ?? 0;
      const entry = counts.get(key) ?? { key, name, count: 0, first: offset + match.index };
      entry.count += found;
      counts.set(key, entry);
      rest = blankMatches(rest, everywhere);
    }
    offset += line.length + 1;
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .map(({ key, name, count }) => ({ key, name, count }));
}
