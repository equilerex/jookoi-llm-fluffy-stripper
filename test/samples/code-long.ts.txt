import type { Options } from '../core/types';
import { computeOptimalK } from '../core/adaptive';
import { ERROR_RX } from '../core/keywords';
import { matchesAnyPin, splitLines, truncate } from '../core/util';

export const SEARCH_LINE = /^([^\s:<>=]+):(\d+)[:-](.*)$/;

interface Match {
  line: number;
  text: string;
  raw: string;
  score: number;
}

/** grep/ripgrep output: cap matches per file, rank by error words and pins, keep first and last. */
export function cleanSearch(text: string, options: Options): string {
  const files = new Map<string, Match[]>();
  const passthrough: string[] = [];
  for (const raw of splitLines(text)) {
    if (!raw.trim()) continue;
    const m = SEARCH_LINE.exec(raw);
    if (!m) {
      passthrough.push(raw);
      continue;
    }
    const content = m[3] ?? '';
    const file = m[1] ?? '';
    let score = 0;
    if (ERROR_RX.test(content)) score += 0.5;
    if (matchesAnyPin(content, options.pins)) score += 0.8;
    const list = files.get(file) ?? [];
    list.push({
      line: Number(m[2]),
      text: content,
      raw: file + ':' + m[2] + ':' + truncate(content, options.maxLen),
      score: Math.min(1, score),
    });
    files.set(file, list);
  }
  if (!files.size) return text;

  const ranked = [...files].sort((a, b) => sum(b[1]) - sum(a[1]));
  const maxFiles = Math.max(3, Math.round(15 * options.bias));
  const kept = ranked.slice(0, maxFiles);
  const all = kept.flatMap(([f, ms]) => ms.map((m) => f + ':' + m.line + ':' + m.text));
  const budget = computeOptimalK(all, options.bias, 5, 30);
  const perFile = Math.max(2, Math.round(5 * options.bias));

  const out: string[] = [];
  let total = 0;
  for (const [file, matches] of kept) {
    const room = Math.max(0, Math.min(perFile, budget - total));
    const pinned = matches.filter((m) => m.score >= 0.8);
    const chosen = new Set<Match>(pinned);
    const take = (m: Match | undefined) => {
      if (m && chosen.size < Math.max(room, pinned.length)) chosen.add(m);
    };
    take(matches[0]);
    if (matches.length > 1) take(matches[matches.length - 1]);
    [...matches].sort((a, b) => b.score - a.score || a.line - b.line).forEach(take);
    const ordered = [...chosen].sort((a, b) => a.line - b.line);
    ordered.forEach((m) => out.push(m.raw));
    total += ordered.length;
    const lost = matches.length - ordered.length;
    if (lost > 0) out.push('[... and ' + lost + ' more matches in ' + file + ']');
  }
  const droppedFiles = ranked.length - kept.length;
  if (droppedFiles > 0) out.push('[' + droppedFiles + ' more files with matches not shown]');
  return [...passthrough, ...out].join('\n');
}

const sum = (ms: Match[]) => ms.reduce((a, m) => a + m.score + 0.1, 0);
