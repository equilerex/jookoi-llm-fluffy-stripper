import { cleanText } from '../compressors/text';
import { isGitStatus } from '../core/util';
import type { SourceType } from './source-type';

/** Any text can be read as text, so it wins only when nothing else is likely. */
const FALLBACK_SCORE = 0.3;

export const text: SourceType = {
  id: 'text',
  label: 'Plain text',
  detect: () => FALLBACK_SCORE,
  outputs: [
    {
      id: 'text',
      label: 'Text',
      run: (source, options) => (isGitStatus(source) ? source : cleanText(source, options)),
    },
  ],
  settings: [],
  levelHints: {
    light: 'Removes trailing spaces and extra blank lines. Every sentence stays.',
    normal: 'Light, plus repeated sentences go.',
    hard: 'Normal, plus only the most informative half of the sentences stays.',
  },
};
