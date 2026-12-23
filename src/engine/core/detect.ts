import type { Detection, SourceTypeId } from '../contract';
import { SOURCE_TYPES } from '../sources/registry';
import { createSample } from '../sources/source-type';
import { isMixed, splitIntoSections, type Section } from './mixed';

/** A second type this close to the first is offered as an alternative. */
const CLOSE = 0.1;
const WORTH_OFFERING = 0.5;

/** Types that own the whole paste. JSON or fenced code inside them is part of them. */
const NEVER_MIXED = new Set<SourceTypeId>(['json', 'diff', 'html', 'markdown', 'search', 'table']);

/** The best single type for a text. Every type scores it and the highest score wins. */
export function detectSingle(text: string): Detection & { source: SourceTypeId } {
  const sample = createSample(text);
  const [first, second] = SOURCE_TYPES.map((type) => ({
    id: type.id,
    score: type.detect(sample),
  })).sort((a, b) => b.score - a.score);
  if (!first) return { source: 'text', confidence: 0 };
  const close = second && second.score >= WORTH_OFFERING && first.score - second.score < CLOSE;
  return {
    source: first.id,
    confidence: first.score,
    ...(close ? { runnerUp: second.id } : {}),
  };
}

export interface TypedSection extends Section {
  source: SourceTypeId;
}

function typeOfSection(section: Section): SourceTypeId {
  if (section.kind === 'json' || section.kind === 'search') return section.kind;
  if (section.kind === 'fence') return /^json$/i.test(section.lang ?? '') ? 'json' : 'code';
  return detectSingle(section.text).source;
}

/** The parts of a mixed paste, or null when the text is one type throughout. */
export function splitMixed(text: string, whole: Detection): TypedSection[] | null {
  if (whole.source === 'mixed' || NEVER_MIXED.has(whole.source) || whole.confidence >= 0.97)
    return null;
  if (!isMixed(text)) return null;
  const sections = splitIntoSections(text).map((s) => ({ ...s, source: typeOfSection(s) }));
  return new Set(sections.map((s) => s.source)).size > 1 ? sections : null;
}

export function detect(text: string): Detection {
  const whole = detectSingle(text);
  const sections = splitMixed(text, whole);
  if (!sections) return whole;
  return {
    source: 'mixed',
    confidence: whole.confidence,
    parts: [...new Set(sections.map((s) => s.source))],
  };
}
