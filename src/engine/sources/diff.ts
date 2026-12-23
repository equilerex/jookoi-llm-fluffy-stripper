import { cleanDiff } from '../compressors/diff';
import type { SourceType } from './source-type';

const HEADER = /^(?:diff --(?:git|cc|combined) |--- a\/|@@ -\d+)/;
const FILE_HEADER = /^diff --(?:git|cc|combined) |^--- \S.*\r?\n\+\+\+ \S/m;

export const diff: SourceType = {
  id: 'diff',
  label: 'Git diff',
  detect(sample) {
    const headers = sample.lines.filter((line) => HEADER.test(line)).length;
    const changes = sample.lines.filter((line) => /^[+-][^+-]/.test(line)).length;
    return headers && (headers >= 2 || changes) ? 0.96 : 0;
  },
  canRead: (text) => FILE_HEADER.test(text),
  outputs: [{ id: 'diff', label: 'Diff', run: cleanDiff }],
  settings: [],
  levelHints: {
    light: 'Removes index lines. Every change stays.',
    normal: 'Light, plus less context, and lock files and build output become one line.',
    hard: 'Normal, plus only the largest files and most relevant changes stay.',
  },
};
