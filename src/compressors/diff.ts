import type { Options } from '../core/types';
import { matchesAnyPin, splitLines } from '../core/util';

interface Hunk { header: string; lines: string[]; additions: number; deletions: number; score: number; newStart: number }
interface FileDiff { header: string[]; hunks: Hunk[]; binary: boolean; additions: number; deletions: number }

const PRIORITY_RX = [
  /\b(?:error|exception|fail(?:ed|ure)?|fatal|critical|crash|panic)\b/i,
  /\b(?:important|note|todo|fixme|hack|xxx|bug|fix)\b/i,
  /\b(?:security|auth|password|secret|token)\b/i,
];

function parseDiff(text: string): { pre: string[]; files: FileDiff[] } {
  const pre: string[] = [];
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: Hunk | null = null;
  for (const line of splitLines(text)) {
    if (/^diff --(?:git|cc|combined)/.test(line)) {
      file = { header: [line], hunks: [], binary: false, additions: 0, deletions: 0 };
      files.push(file);
      hunk = null;
    } else if (!file) {
      pre.push(line);
    } else if (/^@@/.test(line)) {
      const m = /\+(\d+)/.exec(line);
      hunk = { header: line, lines: [], additions: 0, deletions: 0, score: 0, newStart: m ? Number(m[1]) : 0 };
      file.hunks.push(hunk);
    } else if (hunk) {
      hunk.lines.push(line);
      if (/^\+(?!\+\+)/.test(line)) { hunk.additions++; file.additions++; }
      else if (/^-(?!--)/.test(line)) { hunk.deletions++; file.deletions++; }
    } else if (/^Binary files/.test(line)) {
      file.binary = true;
    } else if (!/^index /.test(line)) {
      file.header.push(line);
    }
  }
  return { pre, files };
}

function scoreHunk(h: Hunk, pins: string[]): number {
  let s = Math.min(0.3, 0.03 * (h.additions + h.deletions));
  const body = h.lines.join('\n');
  if (PRIORITY_RX.some((r) => r.test(body))) s += 0.3;
  if (matchesAnyPin(body, pins)) s += 0.5;
  return Math.min(1, s);
}

function reduceContext(lines: string[], context: number): string[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (/^[+-]/.test(l) || l.startsWith('\\')) {
      for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep[j] = true;
    }
  });
  if (!keep.some(Boolean)) lines.slice(0, context).forEach((_, i) => { keep[i] = true; });
  return lines.filter((_, i) => keep[i]);
}

export function cleanDiff(text: string, options: Options): string {
  const { pre, files } = parseDiff(text);
  if (!files.length) return text;
  const maxFiles = Math.max(3, Math.round(20 * options.bias));
  const maxHunks = Math.max(2, Math.round(10 * options.bias));
  const context = options.bias < 0.7 ? 1 : 2;

  const shown = [...files].sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions)).slice(0, maxFiles);
  const shownSet = new Set(shown);
  const out: string[] = [...pre];
  let omittedHunks = 0;

  for (const f of files) {
    if (!shownSet.has(f)) continue;
    out.push(...f.header);
    if (f.binary) { out.push('Binary files differ'); continue; }
    f.hunks.forEach((h) => { h.score = scoreHunk(h, options.pins); });
    let chosen = f.hunks;
    if (f.hunks.length > maxHunks) {
      const first = f.hunks[0];
      const last = f.hunks[f.hunks.length - 1];
      const middle = f.hunks.slice(1, -1).sort((a, b) => b.score - a.score).slice(0, maxHunks - 2);
      chosen = [first, ...middle, last].sort((a, b) => a.newStart - b.newStart);
      omittedHunks += f.hunks.length - chosen.length;
    }
    for (const h of chosen) {
      out.push(h.header, ...reduceContext(h.lines, context));
    }
  }
  const totalAdd = files.reduce((n, f) => n + f.additions, 0);
  const totalDel = files.reduce((n, f) => n + f.deletions, 0);
  out.push('[' + files.length + ' files changed, +' + totalAdd + ' -' + totalDel + ' lines' +
    (omittedHunks ? ', ' + omittedHunks + ' hunks omitted' : '') +
    (files.length > shown.length ? ', ' + (files.length - shown.length) + ' files not shown' : '') + ']');
  return out.join('\n');
}
