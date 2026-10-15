import type { Kind } from './types';
import { parseTable } from '../compressors/tabular';
import { SEARCH_LINE } from '../compressors/search';
import { splitLines } from './util';

export type Detected = Kind | 'passthrough';
export interface Detection { kind: Detected; confidence: number }

const GIT_STATUS_HEADER = /^(?:On branch |HEAD detached (?:at|from) )/;
const GIT_STATUS_SECTION = /^(?:Changes to be committed:|Changes not staged for commit:|Untracked files:|Unmerged paths:)/m;

const FRAMEWORK_ERROR_SIGNALS = /The above error occurred in|An error occurred in the <|Minified React error|\bNG0\d{3,4}\b|R3InjectorError|NullInjectorError|\[Vue warn\]|Hydration failed|There was an error while hydrating|Caused by:|\[cause\]/;

const LOG_PATTERNS: RegExp[] = [
  /\b(?:ERROR|FAIL|FAILED|FATAL|CRITICAL)\b/i,
  /\b(?:WARN|WARNING)\b/i,
  /\b(?:INFO|DEBUG|TRACE)\b/i,
  /^\s*\[?\d{4}-\d{2}-\d{2}/,
  /^\s*\[\d{2}:\d{2}:\d{2}\]/,
  /^\s*(?:PASSED|FAILED|SKIPPED)/,
  /^npm ERR!|^yarn error|^cargo error/,
  /Traceback \(most recent call last\)/,
  /^\w*(?:Error|Exception):/,
  /^\s*at\s+[\w.$/<>]+\(/,
  /^\s*at async \S/,
  /^\s+at \S+:\d+:\d+$/,
  /^Caused by: /,
  /^(?:panic|fatal error): /,
  /^\s*(?:Uncaught|Unhandled)/,
  /^VM\d+ /,
];

const TEST_SIGNALS = /✓|✔|✕|Tests?:\s+\d|Test Suites?:|Test Files\s+\d|\d+ (?:passed|failing|passing)|test session starts|\bRan \d+ tests?/i;

export function looksLikeJson(text: string): boolean {
  const t = text.trim();
  if (!/^[[{]/.test(t)) return false;
  try { JSON.parse(t); return true; } catch { return false; }
}

export function isGitStatus(text: string): boolean {
  const first = text.trimStart().split('\n', 1)[0] ?? '';
  return GIT_STATUS_HEADER.test(first) && GIT_STATUS_SECTION.test(text);
}

function detectCode(text: string): number {
  const lines = splitLines(text).filter((l) => l.trim());
  if (lines.length < 3) return 0;
  const patterns = [
    /^\s*(?:import|export|const|let|var|function|class|interface|type|enum|async function|public|private|protected|package|func|fn|use|pub|def|from \w+ import|namespace|using)\b/,
    /^\s*@\w+/,
    /=>\s*[{(]|^\s*\}\s*;?$|\)\s*\{\s*$/,
    /;\s*$/,
    /^\s*(?:if|for|while|switch|return|try|catch)\b/,
  ];
  const hits = lines.filter((l) => patterns.some((p) => p.test(l))).length;
  return hits >= 3 ? Math.min(1, 0.4 + 0.6 * (hits / lines.length)) : 0;
}

function detectConfig(text: string): number {
  const lines = splitLines(text).filter((l) => l.trim() && !/^\s*[#;]/.test(l));
  if (lines.length < 3 || /^\s*[{<]/.test(text)) return 0;
  const toml = lines.filter((l) => /^\s*\[\[?[\w.\-"' ]+\]\]?\s*$/.test(l) || /^\s*[\w.\-"']+\s*=\s*\S/.test(l)).length;
  const yaml = lines.filter((l) => /^\s*(?:-\s+)?[\w.\-/"']+\s*:(?:\s|$)/.test(l) || /^\s*-\s+\S/.test(l) || /^---\s*$/.test(l)).length;
  const prose = lines.filter((l) => /[.!?]$/.test(l.trim())).length / lines.length;
  const share = Math.max(toml, yaml) / lines.length;
  return share >= 0.6 && prose < 0.5 ? Math.min(0.9, 0.55 + 0.35 * share) : 0;
}

export function detect(text: string): Detection {
  const t = text.trim();
  if (!t) return { kind: 'text', confidence: 0 };
  if (looksLikeJson(t)) return { kind: 'json', confidence: 1 };
  if (isGitStatus(t)) return { kind: 'passthrough', confidence: 1 };

  const lines = splitLines(t).slice(0, 500);
  const headers = lines.filter((l) => /^(?:diff --git|diff --cc|--- a\/|@@\s+-\d+)/.test(l)).length;
  const changes = lines.filter((l) => /^[+-][^+-]/.test(l)).length;
  if (headers && Math.min(1, 0.5 + 0.2 * headers + 0.05 * changes) >= 0.7) return { kind: 'diff', confidence: 0.9 };

  const head = t.slice(0, 3000);
  if (/^<!doctype html|^<html/i.test(t) || (/^<[a-z]/i.test(t) && (head.match(/<(?:div|span|script|style|link|meta|nav|header|footer|aside|article|section|main|ul|p|table)[\s>]/gi) ?? []).length >= 3)) {
    return { kind: 'html', confidence: 0.9 };
  }

  const nonEmpty = lines.filter((l) => l.trim());
  const searchHits = nonEmpty.slice(0, 100).filter((l) => SEARCH_LINE.test(l) && !/^\s*\[?\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}/.test(l)).length;
  if (searchHits >= 2 && searchHits / Math.min(100, nonEmpty.length) >= 0.3) return { kind: 'search', confidence: 0.8 };

  const logHits = nonEmpty.slice(0, 200).filter((l) => LOG_PATTERNS.some((p) => p.test(l))).length;
  const logRatio = logHits / Math.min(200, nonEmpty.length);
  const errorLines = nonEmpty.filter((l) => /\b(?:error|exception)\b/i.test(l)).length;
  if (FRAMEWORK_ERROR_SIGNALS.test(t) && errorLines >= 2) return { kind: 'errors', confidence: 0.8 };
  if (TEST_SIGNALS.test(t) || /^\s*(?:PASS|FAIL)\b/m.test(t)) return { kind: 'tests', confidence: 0.8 };
  if (logRatio >= 0.1) return { kind: 'logs', confidence: Math.min(1, 0.3 + 0.5 * logRatio) };

  if (parseTable(t)) return { kind: 'tabular', confidence: 0.8 };
  if (detectConfig(t) >= 0.6) return { kind: 'config', confidence: 0.7 };
  if (detectCode(t) >= 0.5) return { kind: 'code', confidence: 0.6 };
  return { kind: 'text', confidence: 0.5 };
}
