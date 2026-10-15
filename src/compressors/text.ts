import type { Options } from '../core/types';
import { splitLines } from '../core/util';

const SALIENT_WORDS = new Set(['error', 'exception', 'failed', 'failure', 'fail', 'warning', 'traceback', 'assert', 'todo', 'fixme']);
const tokenize = (s: string) => s.toLowerCase().match(/[a-z0-9_]+/g) ?? [];

function isSalient(word: string): boolean {
  return /\d/.test(word) || SALIENT_WORDS.has(word.toLowerCase())
    || (word.length >= 2 && word === word.toUpperCase() && /[A-Z]/.test(word))
    || /^[A-Za-z_]\w*\.[A-Za-z_]\w*$/.test(word);
}

/** BM25 for one document against a query (Headroom relevance/bm25.py, k1=1.5, b=0.75). */
function bm25(segment: string[], query: string[], docFreq: Map<string, number>, docs: number, avgLen: number): number {
  const tf = new Map<string, number>();
  segment.forEach((t) => tf.set(t, (tf.get(t) ?? 0) + 1));
  let score = 0;
  for (const term of query) {
    const f = tf.get(term) ?? 0;
    if (!f) continue;
    const n = docFreq.get(term) ?? 0;
    const idf = Math.log((docs - n + 0.5) / (n + 0.5) + 1);
    score += idf * (f * 2.5) / (f + 1.5 * (1 - 0.75 + 0.75 * segment.length / (avgLen || 1)));
  }
  return Math.min(1, score / 10);
}

function shingles(words: string[]): Set<string> {
  const out = new Set<string>();
  if (words.length < 3) { out.add(words.join(' ')); return out; }
  for (let i = 0; i <= words.length - 3; i++) out.add(words.slice(i, i + 3).join(' '));
  return out;
}

/**
 * Extractive prose reduction (Headroom TextCrusher): split into sentences, score by recency,
 * query relevance (pinned terms) and salience, drop near-duplicates, keep the top slice verbatim.
 */
export function cleanText(text: string, options: Options): string {
  const segments: string[] = [];
  for (const line of splitLines(text)) {
    const t = line.trim();
    if (!t) continue;
    segments.push(...t.split(/(?<=[.!?])\s+/).filter(Boolean));
  }
  if (segments.length < 6) return text;

  const tokens = segments.map(tokenize);
  const query = options.pins.flatMap(tokenize);
  const docFreq = new Map<string, number>();
  tokens.forEach((ts) => new Set(ts).forEach((t) => docFreq.set(t, (docFreq.get(t) ?? 0) + 1)));
  const avgLen = tokens.reduce((n, t) => n + t.length, 0) / tokens.length;

  const scores = segments.map((seg, i) => {
    const words = seg.split(/\s+/);
    const salience = words.filter(isSalient).length / (words.length + 1);
    const relevance = query.length ? bm25(tokens[i], query, docFreq, segments.length, avgLen) : 0;
    const base = (i + 1) / segments.length + 2 * relevance + 1.5 * salience;
    return seg.length < 12 ? base * 0.25 : base;
  });

  const targetChars = segments.join('\n').length * Math.min(1, Math.max(0.05, 0.5 * options.bias));
  const order = segments.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b);
  const covered = new Set<string>();
  const kept: number[] = [];
  let chars = 0;
  for (const i of order) {
    if (chars >= targetChars) break;
    const sh = shingles(segments[i].toLowerCase().split(/\s+/));
    const already = [...sh].filter((s) => covered.has(s)).length;
    if (sh.size && already / sh.size >= 0.85) continue;
    sh.forEach((s) => covered.add(s));
    kept.push(i);
    chars += segments[i].length;
  }
  kept.sort((a, b) => a - b);
  const omitted = segments.length - kept.length;
  return kept.map((i) => segments[i]).join('\n') + (omitted ? '\n[' + omitted + ' of ' + segments.length + ' sentences omitted]' : '');
}
