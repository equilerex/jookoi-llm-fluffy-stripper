import { matchesAnyPin, splitLines } from '../core/util';

const MIN_LINE_CHARS = 300;
const MAX_SPACE_RATIO = 0.06;
const MIN_DENSE_TOTAL_CHARS = 2000;
const HEAD_CHARS = 160;
const TAIL_CHARS = 80;

const looksLikeJsonLine = (line: string): boolean => {
  const t = line.trim();
  return (t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'));
};

function isDense(line: string): boolean {
  if (line.length < MIN_LINE_CHARS || line.includes('\t')) return false;
  const spaces = (line.match(/ /g) ?? []).length;
  return spaces / line.length < MAX_SPACE_RATIO && !looksLikeJsonLine(line);
}

/** Minified JS/CSS, base64 and similar: keep the head and tail of each very long, space-poor line. */
export function elideDenseLines(text: string, pins: string[] = []): string {
  if (text.length < MIN_LINE_CHARS) return text;
  const lines = splitLines(text);
  const denseTotal = lines.filter(isDense).reduce((n, l) => n + l.length, 0);
  if (denseTotal < MIN_DENSE_TOTAL_CHARS) return text;
  return lines
    .map((l) =>
      isDense(l) && !matchesAnyPin(l, pins)
        ? l.slice(0, HEAD_CHARS) +
          ' ...[' +
          (l.length - HEAD_CHARS - TAIL_CHARS) +
          ' chars of dense machine-generated content elided]... ' +
          l.slice(-TAIL_CHARS)
        : l,
    )
    .join('\n');
}

export const hasDenseLines = (text: string): boolean => splitLines(text).some(isDense);
