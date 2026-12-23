import type { Options } from '../core/types';
import { ERROR_RX } from '../core/keywords';
import { isHard, isLight, matchesAnyPin, shorten, splitLines } from '../core/util';

/** `file:line:text`. A log line that starts with a time or date is not one. */
export const SEARCH_LINE =
  /^(?!\d{1,2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T ]\d)((?:[A-Za-z]:(?=[\\/]))?[^\s:<>=]+):(\d+)[:-](.*)$/;

interface Match {
  numbers: number[];
  text: string;
  score: number;
}

const MATCHES_PER_FILE = 10;

/**
 * grep/ripgrep output, grouped by file so each path is written once. Normal joins equal lines and
 * limits very long files. Hard also limits the number of files.
 */
export function cleanSearch(text: string, options: Options): string {
  const files = new Map<string, Match[]>();
  const other: string[] = [];
  const light = isLight(options.bias);
  let repeated = 0;
  for (const raw of splitLines(text)) {
    if (!raw.trim() || raw === '--') continue;
    const parts = SEARCH_LINE.exec(raw);
    if (!parts) {
      other.push(raw);
      continue;
    }
    const [, file = '', number, content = ''] = parts;
    const list = files.get(file) ?? [];
    files.set(file, list);
    const same = light ? undefined : list.find((m) => m.text === content.trim());
    if (same) {
      same.numbers.push(Number(number));
      repeated++;
      continue;
    }
    const pinned = matchesAnyPin(file + ' ' + content, options.pins);
    const score = (ERROR_RX.test(content) ? 1 : 0) + (pinned ? 2 : 0);
    list.push({ numbers: [Number(number)], text: content.trim(), score });
  }
  if (!files.size) return text;
  if (repeated) options.report?.('repeated match', repeated);

  const hard = isHard(options.bias);
  const perFile = light
    ? Infinity
    : hard
      ? Math.max(2, Math.round(MATCHES_PER_FILE * options.bias))
      : MATCHES_PER_FILE;
  const maxFiles = hard ? Math.max(3, Math.round(20 * options.bias)) : Infinity;
  const ranked = [...files]
    .map(([file, matches]) => ({ file, weight: weight(matches) }))
    .sort((a, b) => b.weight - a.weight)
    .map(({ file }) => file);
  const shown = new Set(ranked.filter((f, i) => i < maxFiles || files.get(f)!.some(isPinned)));

  const out = [...other];
  let lost = 0;
  for (const [file, matches] of files) {
    if (!shown.has(file)) continue;
    const best = [...matches].sort((a, b) => b.score - a.score || a.numbers[0]! - b.numbers[0]!);
    const kept = new Set(best.filter((m, i) => i < perFile || isPinned(m)));
    out.push(file);
    for (const m of matches) {
      if (kept.has(m))
        out.push(m.numbers.join(',') + ': ' + shorten(m.text, options.maxLen, options.pins));
    }
    const left = matches.length - kept.size;
    if (left) out.push('[... and ' + left + ' more matches in this file]');
    lost += left;
  }
  if (lost) options.report?.('match', lost);
  const hiddenFiles = files.size - shown.size;
  if (hiddenFiles) {
    out.push('[' + hiddenFiles + ' more files with matches not shown]');
    options.report?.('file', hiddenFiles);
  }
  return out.join('\n');
}

const isPinned = (match: Match) => match.score >= 2;
const weight = (matches: Match[]) => matches.reduce((sum, m) => sum + m.score + 0.1, 0);
