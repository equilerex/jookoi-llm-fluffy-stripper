import { cleanTabular, parseTable } from '../compressors/tabular';
import { interfacesOutput } from './interfaces-output';
import { shareOf, type SourceType } from './source-type';

export const table: SourceType = {
  id: 'table',
  label: 'CSV / table',
  detect(sample) {
    const parsed = parseTable(sample.trimmed);
    if (!parsed) return 0;
    // A document that contains a pipe table is markdown, not a table.
    if (parsed.format === 'markdown' && shareOf(sample, (line) => line.includes('|')) < 0.9)
      return 0;
    return 0.8;
  },
  canRead: (text) => parseTable(text) !== null,
  outputs: [
    {
      id: 'table',
      label: 'Table',
      run: (text, options) => cleanTabular(text, { ...options, jsonArrays: 'sample' }),
    },
    interfacesOutput,
  ],
  settings: [],
  textLimit: { normal: 300, hard: 80 },
  levelHints: {
    light: 'Removes column padding. Every row stays.',
    normal:
      'Long tables keep a few example rows, errors and unusual rows, then describe the columns.',
    hard: 'Normal, with fewer example rows.',
  },
};
