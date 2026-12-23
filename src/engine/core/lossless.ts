import { splitLines } from './util';

const MULTILINE_TEXT = /`[^`]*`|"""[\s\S]*?"""|'''[\s\S]*?'''/g;

/** Removes blank lines and trailing spaces, but not inside a text value that spans lines. */
export function dropBlankLines(text: string): { text: string; count: number } {
  const lines = splitLines(text);
  const locked = new Set<number>();
  const normalised = lines.join('\n');
  for (const match of normalised.matchAll(MULTILINE_TEXT)) {
    if (!match[0].includes('\n')) continue;
    const from = splitLines(normalised.slice(0, match.index)).length - 1;
    const span = splitLines(match[0]).length;
    for (let i = 0; i < span; i++) locked.add(from + i);
  }
  const kept = lines.flatMap((line, i) => {
    if (locked.has(i)) return [line];
    return line.trim() ? [line.trimEnd()] : [];
  });
  return { text: kept.join('\n'), count: lines.length - kept.length };
}

/** A run of N >= 2 identical consecutive lines becomes the line plus `... (repeated N times)`. */
export function collapseRuns(text: string): string {
  const lines = splitLines(text);
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    let j = i;
    while (j < lines.length && lines[j] === lines[i]) j++;
    out.push(lines[i]!);
    if (j - i >= 2) out.push('... (repeated ' + (j - i) + ' times)');
    i = j;
  }
  return out.join('\n');
}

const FOLD_MIN_BLOCK = 3;
const FOLD_MAX_BLOCK = 64;
const FOLD_MAX_CANDIDATES = 8;
const FOLD_MAX_LINES = 20000;

/**
 * Headroom fold_repeated_blocks: a block of >= 3 lines that already appeared earlier is replaced
 * by a pointer. The block never overlaps its source, so the original stays physically in the text.
 */
export function foldRepeatedBlocks(text: string): string {
  const lines = splitLines(text);
  if (lines.length < 6 || lines.length > FOLD_MAX_LINES) return text;
  const positions = new Map<string, number[]>();
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    let best = 0;
    let bestDistance = 0;
    const candidates = positions.get(lines[i]!) ?? [];
    for (const start of candidates.slice(-FOLD_MAX_CANDIDATES)) {
      const distance = i - start;
      let len = 0;
      while (
        len < FOLD_MAX_BLOCK &&
        len < distance &&
        i + len < lines.length &&
        lines[start + len] === lines[i + len]
      )
        len++;
      if (len > best) {
        best = len;
        bestDistance = distance;
      }
    }
    if (best >= FOLD_MIN_BLOCK) {
      out.push('... (repeats ' + best + ' lines from ' + bestDistance + ' lines back)');
      for (let k = 0; k < best; k++) addPosition(positions, lines[i + k]!, i + k);
      i += best;
    } else {
      out.push(lines[i]!);
      addPosition(positions, lines[i]!, i);
      i++;
    }
  }
  const result = out.join('\n');
  return result.length < text.length ? result : text;
}

function addPosition(map: Map<string, number[]>, line: string, index: number): void {
  const list = map.get(line);
  if (list) list.push(index);
  else map.set(line, [index]);
}
