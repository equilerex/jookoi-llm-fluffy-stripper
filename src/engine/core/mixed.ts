import type { Options } from './types';
import { parseExact, trimJsonValue } from '../compressors/json';
import { SEARCH_LINE } from '../compressors/search';

import { looksLikeJson, splitLines } from './util';

export type SectionKind = 'fence' | 'json' | 'search' | 'text';
export interface Section {
  kind: SectionKind;
  text: string;
  lang?: string;
  atomic?: boolean;
}

const FENCE = /^```(\w*)\s*$/;

/** Headroom is_mixed_content: at least two of five signals. */
export function isMixed(text: string): boolean {
  if (looksLikeJson(text)) return false;
  const lines = splitLines(text);
  let signals = 0;
  if (lines.some((l) => FENCE.test(l))) signals++;
  if (lines.some((l) => /^[^\S\n]*[[{]/.test(l))) signals++;
  if (extractJsonBlocks(lines).length) signals++;
  if ((text.match(/[A-Z][a-z]+\s+\w+\s+\w+/g) ?? []).length > 5) signals++;
  if (lines.some((l) => SEARCH_LINE.test(l))) signals++;
  return signals >= 2;
}

/** Scan a balanced `{...}` / `[...]` starting at `start`; string-aware. Returns end index or -1. */
export function scanBalanced(text: string, start: number): number {
  let curly = 0;
  let square = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') curly++;
    else if (ch === '}') curly--;
    else if (ch === '[') square++;
    else if (ch === ']') square--;
    if (curly < 0 || square < 0) return -1;
    if (curly === 0 && square === 0 && i > start) return i + 1;
  }
  return -1;
}

function extractJsonBlocks(lines: string[]): { from: number; to: number }[] {
  const blocks: { from: number; to: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^[^\S\n]*[[{]/.test(lines[i]!)) continue;
    const rest = lines.slice(i).join('\n');
    const offset = rest.search(/[[{]/);
    const end = scanBalanced(rest, offset);
    if (end < 0) continue;
    const candidate = rest.slice(offset, end);
    try {
      JSON.parse(candidate);
      const consumed = splitLines(rest.slice(0, end)).length;
      blocks.push({ from: i, to: i + consumed });
      i += consumed - 1;
    } catch {
      /* not JSON */
    }
  }
  return blocks;
}

/** Cut one block into typed sections: fenced code, JSON blocks, grep runs, and everything else. */
export function splitIntoSections(text: string): Section[] {
  const lines = splitLines(text);
  const sections: Section[] = [];
  const jsonBlocks = new Map(extractJsonBlocks(lines).map((b) => [b.from, b.to]));
  let buffer: string[] = [];
  const flushText = () => {
    if (buffer.some((l) => l.trim())) sections.push({ kind: 'text', text: buffer.join('\n') });
    buffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const fence = FENCE.exec(lines[i]!);
    if (fence && fence[1] !== undefined) {
      let j = i + 1;
      while (j < lines.length && !lines[j]!.startsWith('```')) j++;
      flushText();
      sections.push({
        kind: 'fence',
        lang: fence[1] || undefined,
        text: lines.slice(i + 1, j).join('\n'),
        atomic: true,
      });
      i = j;
      continue;
    }
    const jsonEnd = jsonBlocks.get(i);
    if (jsonEnd !== undefined) {
      flushText();
      sections.push({ kind: 'json', text: lines.slice(i, jsonEnd).join('\n'), atomic: true });
      i = jsonEnd - 1;
      continue;
    }
    if (SEARCH_LINE.test(lines[i]!)) {
      let j = i;
      while (j < lines.length && SEARCH_LINE.test(lines[j]!)) j++;
      if (j - i >= 2) {
        flushText();
        sections.push({ kind: 'search', text: lines.slice(i, j).join('\n') });
        i = j - 1;
        continue;
      }
    }
    buffer.push(lines[i]!);
  }
  flushText();
  return sections;
}

/**
 * Find balanced JSON spans inside prose or logs (a `gh api` dump, an MCP result) and replace each
 * large one with its trimmed form. Surrounding text is kept byte for byte.
 */
export function compressEmbeddedJson(text: string, options: Options): string {
  const minChars = 300;
  const budget = 4 * text.length + 4096;
  let spent = 0;
  let out = '';
  let cursor = 0;
  let i = 0;
  while (i < text.length && spent < budget) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') {
      i++;
      continue;
    }
    const end = scanBalanced(text, i);
    spent += end < 0 ? Math.min(text.length - i, 2000) : end - i;
    if (end < 0 || end - i < minChars) {
      i++;
      continue;
    }
    try {
      JSON.parse(text.slice(i, end));
      const value = parseExact(text.slice(i, end));
      if (value && typeof value === 'object') {
        const removed: [string, number][] = [];
        const replacement = trimJsonValue(value, {
          ...options,
          compact: true,
          report: (what, count) => void removed.push([what, count]),
        });
        if (replacement.length < end - i) {
          removed.forEach(([what, count]) => options.report?.(what, count));
          out += text.slice(cursor, i) + replacement;
          cursor = end;
        }
      }
      i = end;
    } catch {
      i++;
    }
  }
  return out + text.slice(cursor);
}
