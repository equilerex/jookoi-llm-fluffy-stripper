import { cleanLogs } from '../compressors/logs';
import { keepInfoSetting } from './logs';
import type { SourceType } from './source-type';

const RESULT_LINE =
  /^\s*(?:[✓✔√✕✗×●] ?\S|(?:PASS|FAIL)\b)|\b(?:PASSED|FAILED)\b|^test \S+ \.\.\. \w+/;
const TOTALS_LINE =
  /^\s*(?:Tests?|Test Suites?|Test Files):?\s+\d|^=+ .*\b\d+ (?:passed|failed)\b|^\s*\d+ (?:passing|failing)\b|^test result:|^Ran \d+ tests?\b/;

export const tests: SourceType = {
  id: 'tests',
  label: 'Test results',
  detect(sample) {
    const results = sample.lines.filter((line) => RESULT_LINE.test(line)).length;
    const totals = sample.lines.some((line) => TOTALS_LINE.test(line));
    if (totals) return results ? 0.92 : 0.75;
    return results >= 2 && results / sample.lines.length >= 0.2 ? 0.8 : 0;
  },
  outputs: [
    {
      id: 'failures',
      label: 'Failures and totals',
      run: (text, options) => cleanLogs(text, options, true),
    },
  ],
  settings: [keepInfoSetting],
  textLimit: { normal: 500, hard: 200 },
  levelHints: {
    light: 'Removes timestamps, colour codes and blank lines. Every line stays.',
    normal: 'Light, plus passing tests go. All failures and the totals stay.',
    hard: 'Normal, plus only the first failures and the last one stay in full.',
  },
};
