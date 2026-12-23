import type { Options } from '../core/types';
import { isHard, isLight, matchesAnyPin, splitLines } from '../core/util';

const SALIENT_WORDS = new Set([
  'error',
  'exception',
  'failed',
  'failure',
  'fail',
  'warning',
  'traceback',
  'assert',
  'todo',
  'fixme',
]);
function isSalient(word: string): boolean {
  return (
    /\d/.test(word) ||
    SALIENT_WORDS.has(word.toLowerCase()) ||
    (word.length >= 2 && word === word.toUpperCase() && /[A-Z]/.test(word)) ||
    /^[A-Za-z_]\w*\.[A-Za-z_]\w*$/.test(word)
  );
}

function shingles(words: string[]): Set<string> {
  const out = new Set<string>();
  if (words.length < 3) {
    out.add(words.join(' '));
    return out;
  }
  for (let i = 0; i <= words.length - 3; i++) out.add(words.slice(i, i + 3).join(' '));
  return out;
}

/** Hard leaves shorter texts alone. */
const MIN_SENTENCES = 6;
/** Shorter lines, such as `}` or `Yes.`, may repeat for a reason. */
const MIN_REPEAT_WORDS = 5;

/** Trailing spaces and extra blank lines. */
const tidy = (text: string): string =>
  splitLines(text)
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Lines cut into sentences. Joining all pieces gives the text back. */
const sentencesOf = (text: string): string[] => text.split(/(?<=\n)|(?<=[.!?][)"']?[ \t]+)(?=\S)/);

const words = (sentence: string): string[] => sentence.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Which sentences Hard keeps (after Headroom's TextCrusher): scored by salience and position, the
 * first of each paragraph favoured, near-duplicates skipped.
 */
function mostInformative(segments: string[], options: Options): Set<number> {
  const filled = segments.map((s, i) => (s.trim() ? i : -1)).filter((i) => i >= 0);
  const isFirst = (i: number) => i === 0 || !segments[i - 1]!.trim();
  const score = (i: number) => {
    const list = segments[i]!.split(/\s+/).filter(Boolean);
    const salience = list.filter(isSalient).length / (list.length + 1);
    return 1.5 * salience + (isFirst(i) ? 0.5 : 0) + (0.2 * i) / segments.length;
  };
  const kept = new Set(filled.filter((i) => matchesAnyPin(segments[i]!, options.pins)));
  const total = filled.reduce((sum, i) => sum + segments[i]!.length, 0);
  const target = total * Math.max(0.05, options.bias);
  let chars = [...kept].reduce((sum, i) => sum + segments[i]!.length, 0);
  const covered = new Set<string>();
  const ranked = filled.filter((i) => !kept.has(i)).sort((a, b) => score(b) - score(a) || a - b);
  for (const i of ranked) {
    if (chars >= target) break;
    const parts = [...shingles(words(segments[i]!))];
    if (parts.filter((s) => covered.has(s)).length / parts.length >= 0.85) continue;
    parts.forEach((s) => covered.add(s));
    kept.add(i);
    chars += segments[i]!.length;
  }
  return kept;
}

/** Light tidies white space, Normal removes repeated sentences, Hard keeps the informative part. */
export function cleanText(text: string, options: Options): string {
  const source = tidy(text);
  if (isLight(options.bias)) return source;

  const seen = new Set<string>();
  const segments = sentencesOf(source).filter((segment) => {
    const list = words(segment);
    if (list.length < MIN_REPEAT_WORDS) return true;
    const key = list.join(' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const all = sentencesOf(source).filter((s) => s.trim()).length;
  const distinct = segments.filter((s) => s.trim()).length;
  const repeated = all - distinct;
  if (repeated) options.report?.('repeated sentence', repeated);
  const notes = repeated ? [repeated + ' repeated sentences removed'] : [];

  let result = segments.join('');
  if (isHard(options.bias) && distinct >= MIN_SENTENCES) {
    const kept = mostInformative(segments, options);
    const omitted = distinct - kept.size;
    result = segments
      .map((s, i) => {
        if (kept.has(i) || !s.trim()) return s;
        return s.endsWith('\n') ? '\n' : '';
      })
      .join('');
    if (omitted) {
      options.report?.('sentence', omitted);
      notes.push(omitted + ' of ' + distinct + ' sentences omitted');
    }
  }
  return tidy(result) + (notes.length ? '\n[' + notes.join(', ') + ']' : '');
}
