import { cleanConfig } from '../compressors/config';
import { splitLines } from '../core/util';
import { interfacesOutput } from './interfaces-output';
import type { SourceType } from './source-type';

const INI_LINE = /^\s*(?:\[\[?[\w.\-"' ]+\]\]?|[\w.\-"']+\s*=\s*\S.*)\s*$/;
const YAML_KEY = /^\s*(?:-\s+)?[\w.\-/"']+\s*:(?:\s.*[^,;{]|\s*)$/;
const YAML_ITEM = /^\s*-\s+\S|^---\s*$/;

/** Links, bold text and inline code belong to a document with a list or frontmatter. */
const DOCUMENT_MARKUP = /\[[^\]]+\]\([^)\s]+\)|\*\*\S|`[^`]+`/;

/** Share of lines that read as config, or 0 when there are too few keys to tell. */
function configShare(lines: string[]): number {
  const content = lines.filter((line) => line.trim() && !/^\s*[#;]/.test(line));
  const ini = content.filter((line) => INI_LINE.test(line)).length;
  const keys = content.filter((line) => YAML_KEY.test(line)).length;
  const yaml = content.filter((line) => YAML_KEY.test(line) || YAML_ITEM.test(line)).length;
  const best = Math.max(ini, keys >= 2 ? yaml : 0);
  return content.length >= 2 ? best / content.length : 0;
}

export const config: SourceType = {
  id: 'config',
  label: 'Config (YAML, TOML, INI)',
  detect(sample) {
    const sentences = sample.lines.filter((line) => /[.!?]$/.test(line.trim())).length;
    // Indented markup is a text value inside the config, which is fine.
    if (sample.lines.some((line) => /^[^\s#]/.test(line) && DOCUMENT_MARKUP.test(line))) return 0;
    const share = configShare(sample.lines);
    return share >= 0.6 && sentences / sample.lines.length < 0.5 ? 0.55 + 0.35 * share : 0;
  },
  canRead: (text) => configShare(splitLines(text)) > 0,
  outputs: [{ id: 'config', label: 'Config', run: cleanConfig }, interfacesOutput],
  settings: [],
  levelHints: {
    light: 'Removes blank lines and kubectl bookkeeping. Comments stay.',
    normal: 'Light, plus comments go and repeated blocks are folded.',
    hard: 'Normal, plus long lists, texts and values are cut.',
  },
};
