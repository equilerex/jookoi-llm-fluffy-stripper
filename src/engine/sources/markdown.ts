import { cleanMarkdown, markdownToText } from '../compressors/markdown';
import { splitLines } from '../core/util';
import type { Sample, SourceType } from './source-type';

const FENCE_LINE = /^\s*(?:`{3,}|~{3,})/;

/** Points per kind of markup. A lone `# line` or list also occurs in config files, so it counts less. */
const SIGNALS: { pattern: RegExp; points: number; minLines?: number }[] = [
  { pattern: /^#{2,6} \S/, points: 1.5 },
  { pattern: /^# \S/, points: 0.5 },
  { pattern: /\[[^\]]+\]\([^)\s]+\)/, points: 1 },
  { pattern: /^\s*\|?\s*:?-{3,}:?\s*\|/, points: 1 },
  { pattern: /\*\*[^*\s][^*]*\*\*/, points: 0.75 },
  { pattern: /^\s*(?:[-*+]|\d+\.) \S/, points: 1, minLines: 2 },
  { pattern: /^> \S/, points: 0.75 },
];
const NEEDED = 1.5;
/** A closed `---` block of keys at the top, followed by text. */
const FRONTMATTER = /^---\n(?:[\w-]+:.*\n|[ \t-].*\n)+---\n\s*(?![\w-]+:)\S/;

function points(sample: Sample): number {
  const prose: string[] = [];
  let inFence = false;
  let fences = 0;
  for (const line of splitLines(sample.trimmed).slice(0, 1000)) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      fences++;
    } else if (!inFence) prose.push(line);
  }
  return SIGNALS.reduce(
    (sum, s) =>
      sum + (prose.filter((l) => s.pattern.test(l)).length >= (s.minLines ?? 1) ? s.points : 0),
    (fences >= 2 ? 1 : 0) + (FRONTMATTER.test(sample.trimmed.replace(/\r/g, '')) ? NEEDED : 0),
  );
}

export const markdown: SourceType = {
  id: 'markdown',
  label: 'Markdown',
  detect(sample) {
    if (sample.trimmed.startsWith('/*')) return 0;
    const total = points(sample);
    return total < NEEDED ? 0 : Math.min(0.95, 0.65 + 0.1 * (total - NEEDED));
  },
  outputs: [
    { id: 'markdown', label: 'Markdown', run: cleanMarkdown },
    { id: 'text', label: 'Plain text', run: markdownToText },
  ],
  settings: [
    { id: 'keepLinks', label: 'Keep all link and image addresses', defaultValue: false },
    { id: 'keepFrontmatter', label: 'Keep frontmatter', defaultValue: false },
  ],
  levelHints: {
    light: 'Removes comments, badges, blank lines and table padding. All text stays.',
    normal: 'Light, plus frontmatter and image addresses go, and long code and tables are cut.',
    hard: 'Normal, plus link addresses and less important sentences go. Headings always stay.',
  },
};
