/**
 * Ported from @earendil-works/pi-coding-agent@1.9.1, dist/core/tools/edit-diff.js (MIT License,
 * Copyright (c) Mario Zechner and the pi contributors). Adapted to TypeScript. Kept: the tolerant match (smart quotes, dashes,
 * special spaces and trailing whitespace), the rule that every old text must be unique and disjoint, and the splice that keeps the
 * line endings of the untouched lines. Dropped: the display diff (it needs the `diff` package); error messages reworded for
 * `old_text`.
 */

export interface Edit {
  oldText: string;
  newText: string;
}

export interface Replacement {
  matchIndex: number;
  matchLength: number;
  newText: string;
}

export function splitBom(text: string): { bom: string; text: string } {
  return text.startsWith("﻿") ? { bom: "﻿", text: text.slice(1) } : { bom: "", text };
}

export function normalizeToLF(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/**
 * Applies replacements matched in `normalizeToLF(originalContent)` to `originalContent` itself: the text outside the replaced
 * ranges keeps its bytes, including its line endings, and the line breaks of the new text take the line ending of the line where
 * the replaced range starts.
 */
export function applyReplacementsToOriginal(originalContent: string, replacements: readonly Replacement[]): string {
  // Only CRLF changes length when normalizing: the LF of the n-th CRLF (at original offset p) is at p - n in the normalized text.
  let crlfBefore = 0;
  let nextCrlf = originalContent.indexOf("\r\n");
  const toOriginal = (offset: number): number => {
    while (nextCrlf !== -1 && nextCrlf - crlfBefore < offset) {
      crlfBefore++;
      nextCrlf = originalContent.indexOf("\r\n", nextCrlf + 2);
    }
    return offset + crlfBefore;
  };

  const parts: string[] = [];
  let endsWithCr = false;
  const push = (part: string) => {
    if (part.length === 0) return;
    // A CR before a seam and an LF after it would merge into one CRLF: an extra LF makes the CR a line break of its own.
    if (endsWithCr && part[0] === "\n") parts.push("\n");
    parts.push(part);
    endsWithCr = part.endsWith("\r");
  };

  let position = 0;
  for (const replacement of replacements) {
    const start = toOriginal(replacement.matchIndex);
    push(originalContent.slice(position, start));
    const ending = lineEndingAt(originalContent, start);
    push(ending === "\n" ? replacement.newText : replacement.newText.replaceAll("\n", ending));
    position = toOriginal(replacement.matchIndex + replacement.matchLength);
  }
  push(originalContent.slice(position));
  return parts.join("");
}

/** The line ending of the line that holds `offset`; a lone CR only counts in a file with no LF (classic Mac). */
function lineEndingAt(content: string, offset: number): string {
  let lineFeed = content.indexOf("\n", offset);
  if (lineFeed === -1) lineFeed = content.lastIndexOf("\n", offset);
  if (lineFeed === -1) return content.includes("\r") ? "\r" : "\n";
  return content[lineFeed - 1] === "\r" ? "\r\n" : "\n";
}

/** Text for the tolerant match: NFKC, no trailing whitespace per line, ASCII quotes and dashes, plain spaces. */
export function normalizeForFuzzyMatch(text: string): string {
  return text
    .normalize("NFKC")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[  -   　]/g, " ");
}

interface Span {
  start: number;
  end: number;
}

function getLineSpans(content: string): Span[] {
  let offset = 0;
  return (content.match(/[^\n]*\n|[^\n]+/g) ?? []).map((line) => {
    const span = { start: offset, end: offset + line.length };
    offset = span.end;
    return span;
  });
}

function replacementLineRange(lines: readonly Span[], replacement: Replacement): { startLine: number; endLine: number } {
  const replacementEnd = replacement.matchIndex + replacement.matchLength;
  const startLine = lines.findIndex((line) => replacement.matchIndex >= line.start && replacement.matchIndex < line.end);
  if (startLine === -1) throw new Error("Replacement range is outside the base content.");
  let endLine = startLine;
  while (endLine < lines.length && (lines[endLine] as Span).end < replacementEnd) endLine++;
  if (endLine >= lines.length) throw new Error("Replacement range is outside the base content.");
  return { startLine, endLine: endLine + 1 };
}

function applyReplacements(content: string, replacements: readonly Replacement[], offset = 0): string {
  let result = content;
  for (let i = replacements.length - 1; i >= 0; i--) {
    const replacement = replacements[i] as Replacement;
    const matchIndex = replacement.matchIndex - offset;
    result = result.substring(0, matchIndex) + replacement.newText + result.substring(matchIndex + replacement.matchLength);
  }
  return result;
}

/**
 * Turns replacements matched against a normalized view (`baseContent`) into replacements of `originalContent` that keep the
 * lines the edit did not touch exactly as they were: each one is widened to the lines it touches, and only those are rewritten.
 */
function widenReplacementsToLines(originalContent: string, baseContent: string, replacements: readonly Replacement[]): Replacement[] {
  const originalLines = getLineSpans(originalContent);
  const baseLines = getLineSpans(baseContent);
  if (originalLines.length !== baseLines.length) {
    throw new Error("Cannot preserve unchanged lines because the base content has a different line count.");
  }
  const groups: { startLine: number; endLine: number; replacements: Replacement[] }[] = [];
  for (const replacement of [...replacements].sort((a, b) => a.matchIndex - b.matchIndex)) {
    const range = replacementLineRange(baseLines, replacement);
    const current = groups.at(-1);
    if (current && range.startLine < current.endLine) {
      current.endLine = Math.max(current.endLine, range.endLine);
      current.replacements.push(replacement);
      continue;
    }
    groups.push({ ...range, replacements: [replacement] });
  }
  return groups.map((group) => {
    const groupStart = (baseLines[group.startLine] as Span).start;
    const groupEnd = (baseLines[group.endLine - 1] as Span).end;
    const originalStart = (originalLines[group.startLine] as Span).start;
    return {
      matchIndex: originalStart,
      matchLength: (originalLines[group.endLine - 1] as Span).end - originalStart,
      newText: applyReplacements(baseContent.slice(groupStart, groupEnd), group.replacements, groupStart),
    };
  });
}

interface FuzzyMatch {
  found: boolean;
  index: number;
  matchLength: number;
  usedFuzzyMatch: boolean;
}

/** Looks for `oldText`: the exact text first, then the tolerant match in normalized space. */
export function fuzzyFindText(content: string, oldText: string): FuzzyMatch {
  const exactIndex = content.indexOf(oldText);
  if (exactIndex !== -1) return { found: true, index: exactIndex, matchLength: oldText.length, usedFuzzyMatch: false };
  const fuzzyOldText = normalizeForFuzzyMatch(oldText);
  const fuzzyIndex = normalizeForFuzzyMatch(content).indexOf(fuzzyOldText);
  if (fuzzyIndex === -1) return { found: false, index: -1, matchLength: 0, usedFuzzyMatch: false };
  return { found: true, index: fuzzyIndex, matchLength: fuzzyOldText.length, usedFuzzyMatch: true };
}

/** Counts in normalized space: two places that differ only by quotes or trailing spaces are still two places. */
const countOccurrences = (content: string, oldText: string): number => normalizeForFuzzyMatch(content).split(normalizeForFuzzyMatch(oldText)).length - 1;

const label = (editIndex: number, total: number): string => (total === 1 ? "old_text" : `edits[${editIndex}].old_text`);

/**
 * Applies one or more replacements to content already normalized to LF. Every edit is matched against the same original
 * content, so the result does not depend on the order; each `old_text` must be unique and the edits must not overlap. If any edit
 * needs the tolerant match, the work happens in normalized space and is then laid over the original, so the lines the edit did
 * not touch keep their bytes.
 */
export function applyEditsToNormalizedContent(
  normalizedContent: string,
  edits: readonly Edit[],
  path: string,
): { baseContent: string; newContent: string; replacements: Replacement[] } {
  const normalizedEdits = edits.map((edit) => ({ oldText: normalizeToLF(edit.oldText), newText: normalizeToLF(edit.newText) }));
  const total = normalizedEdits.length;

  normalizedEdits.forEach((edit, index) => {
    if (edit.oldText.length === 0) throw new Error(`${label(index, total)} must not be empty in ${path}.`);
  });

  const usedFuzzyMatch = normalizedEdits.some((edit) => fuzzyFindText(normalizedContent, edit.oldText).usedFuzzyMatch);
  const replacementBase = usedFuzzyMatch ? normalizeForFuzzyMatch(normalizedContent) : normalizedContent;

  const matched: (Replacement & { editIndex: number })[] = [];
  normalizedEdits.forEach((edit, index) => {
    const match = fuzzyFindText(replacementBase, edit.oldText);
    if (!match.found) {
      throw new Error(
        `Could not find ${label(index, total)} in ${path}. It must match the file exactly, including whitespace and line breaks: read the file again and copy the text from it.`,
      );
    }
    const occurrences = countOccurrences(replacementBase, edit.oldText);
    if (occurrences > 1) {
      throw new Error(
        `Found ${occurrences} occurrences of ${label(index, total)} in ${path}. The text must be unique: include more surrounding context (the lines before or after it) so it matches only one place.`,
      );
    }
    matched.push({ editIndex: index, matchIndex: match.index, matchLength: match.matchLength, newText: edit.newText });
  });

  matched.sort((a, b) => a.matchIndex - b.matchIndex);
  for (let i = 1; i < matched.length; i++) {
    const previous = matched[i - 1] as (typeof matched)[number];
    const current = matched[i] as (typeof matched)[number];
    if (previous.matchIndex + previous.matchLength > current.matchIndex) {
      throw new Error(`edits[${previous.editIndex}] and edits[${current.editIndex}] overlap in ${path}. Merge them into one edit or target separate regions.`);
    }
  }

  const replacements = usedFuzzyMatch ? widenReplacementsToLines(normalizedContent, replacementBase, matched) : matched;
  const newContent = applyReplacements(normalizedContent, replacements);
  if (newContent === normalizedContent) {
    throw new Error(`No changes made to ${path}. The replacement produced identical content: check for special characters or text that is not what you expect.`);
  }
  return { baseContent: normalizedContent, newContent, replacements };
}
