import { isJsonWithComments, parseLoose, trimJson } from '../compressors/json';
import { interfacesOutput } from './interfaces-output';
import type { SourceType } from './source-type';

function canParse(text: string): boolean {
  try {
    const value = parseLoose(text);
    return typeof value === 'object' && value !== null;
  } catch {
    return false;
  }
}

export const json: SourceType = {
  id: 'json',
  label: 'JSON',
  detect: (sample) => (isJsonWithComments(sample.trimmed) ? 1 : 0),
  canRead: canParse,
  outputs: [
    {
      id: 'json',
      label: 'JSON',
      run: (text, options) => trimJson(text, { ...options, jsonArrays: 'sample' }),
    },
    {
      id: 'table',
      label: 'Table',
      run: (text, options) => trimJson(text, { ...options, jsonArrays: 'table' }),
      levelHints: {
        light: 'Lists become tables. Every row and value stays.',
        normal: 'Lists become tables with every row. Long texts are cut.',
        hard: 'Lists become tables with a sample of the rows.',
      },
    },
    interfacesOutput,
  ],
  settings: [
    {
      id: 'examples',
      label: 'Examples per list',
      defaultValue: 2,
      min: 1,
      max: 20,
      outputs: ['json'],
    },
  ],
  textLimit: { normal: 300, hard: 120 },
  levelHints: {
    light: 'Puts short objects and lists on one line. All values stay, comments go.',
    normal: 'Light, plus long lists keep a few examples, errors and unusual rows.',
    hard: 'Normal, with one example per list, shorter texts and fewer keys.',
  },
};
