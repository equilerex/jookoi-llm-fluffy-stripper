import { cleanSearch, SEARCH_LINE } from '../compressors/search';
import { splitLines } from '../core/util';
import { shareOf, type SourceType } from './source-type';

const TIMESTAMP = /^\s*\[?\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}/;
const isMatch = (line: string) => SEARCH_LINE.test(line) && !TIMESTAMP.test(line);

export const search: SourceType = {
  id: 'search',
  label: 'Search results (grep)',
  detect(sample) {
    const share = shareOf(sample, isMatch);
    return share >= 0.3 && sample.lines.filter(isMatch).length >= 2 ? 0.55 + 0.42 * share : 0;
  },
  canRead: (text) => splitLines(text).some(isMatch),
  outputs: [{ id: 'matches', label: 'Matches', run: cleanSearch }],
  settings: [],
  textLimit: { normal: 300, hard: 120 },
  levelHints: {
    light: 'Writes each file name once. Every match stays.',
    normal: 'Light, plus equal lines are joined and a file shows at most 10 matches.',
    hard: 'Normal, with fewer matches per file and fewer files.',
  },
};
