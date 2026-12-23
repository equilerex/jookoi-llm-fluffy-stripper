import { codeSkeleton } from '../compressors/code';
import { deobfuscate, inspectCode } from '../tools/deobfuscate';
import { interfacesOutput } from './interfaces-output';
import type { SourceType } from './source-type';

const CODE_LINE: RegExp[] = [
  /^\s*(?:import|export|const|let|var|function|class|interface|type|enum|async function|public|private|protected|package|func|fn|use|pub|def|from \w+ import|namespace|using)\b/,
  /^\s*@\w+/,
  /=>\s*[{(]|^\s*\}\s*;?$|\)\s*\{\s*$/,
  /;\s*$/,
  /^\s*(?:if|for|while|switch|return|try|catch)\b/,
];
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;
const MIN_SHARE = 0.17;

export const code: SourceType = {
  id: 'code',
  label: 'Code',
  detect(sample) {
    const lines = sample.lines.filter((line) => !COMMENT_LINE.test(line));
    const hits = lines.filter((line) => CODE_LINE.some((pattern) => pattern.test(line))).length;
    const share = lines.length ? hits / lines.length : 0;
    if (hits >= 3 && share >= MIN_SHARE) return 0.4 + 0.55 * share;
    // Minified code is one or two very long lines, so counting lines says nothing.
    return inspectCode(sample.trimmed).minified && /[;{}]/.test(sample.trimmed) && hits ? 0.6 : 0;
  },
  outputs: [
    { id: 'outline', label: 'Outline', run: codeSkeleton },
    {
      id: 'formatted',
      label: 'Formatted',
      conversion: true,
      needsNetwork: (text, { smartRename }) => {
        const found = inspectCode(text);
        return smartRename || found.obfuscated || found.bundled;
      },
      async run(text, options, messages) {
        const { code: formatted, steps } = await deobfuscate(text, {
          smartRename: options.smartRename,
        });
        messages.push(...steps);
        return formatted.trimEnd();
      },
    },
    interfacesOutput,
  ],
  settings: [
    {
      id: 'smartRename',
      label: 'Rename mangled names (needs internet)',
      defaultValue: false,
      outputs: ['formatted'],
    },
  ],
  levelHints: {
    light: 'Removes blank lines. All code and comments stay.',
    normal: 'Keeps imports, types and signatures. Long function bodies become one line.',
    hard: 'Normal, with short function bodies replaced too.',
  },
};
