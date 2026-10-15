import type { Options } from '../core/types';
import { splitLines } from '../core/util';
import { collapseRuns, foldRepeatedBlocks } from '../core/lossless';

/** Block keys that are pure server bookkeeping in `kubectl get -o yaml` output. */
const K8S_NOISE_BLOCKS = ['managedFields'];
const K8S_NOISE_LINES = /^\s*(?:creationTimestamp|resourceVersion|uid|generation|selfLink|observedGeneration):/;

function dropYamlBlocks(lines: string[], keys: string[]): string[] {
  const out: string[] = [];
  let skipIndent = -1;
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    if (skipIndent >= 0) {
      if (!line.trim() || indent > skipIndent) continue;
      skipIndent = -1;
    }
    const m = /^(\s*)(?:- )?([\w.-]+):/.exec(line);
    if (m && keys.includes(m[2])) { skipIndent = m[1].length; continue; }
    out.push(line);
  }
  return out;
}

/** YAML/TOML/INI: drop comments and blank lines, then fold repeated lines and blocks. */
export function cleanConfig(text: string, options: Options): string {
  let lines = splitLines(text);
  const isYaml = /^\s*[\w.-]+:\s/m.test(text) && !/^\s*\[[\w.-]+\]\s*$/m.test(text);
  const hasBlockScalar = /:\s*[|>][+-]?\d*\s*$/m.test(text);
  const hasTomlMultiline = /"""|'''/.test(text);

  if (isYaml && /^apiVersion:/m.test(text) && /^kind:/m.test(text)) {
    lines = dropYamlBlocks(lines, K8S_NOISE_BLOCKS).filter((l) => !K8S_NOISE_LINES.test(l));
  }
  if (!hasBlockScalar && !hasTomlMultiline) {
    lines = lines.filter((l) => l.trim() !== '' && !/^\s*#/.test(l) && !(/^\s*;/.test(l) && !isYaml));
  }
  const joined = lines.join('\n');
  const folded = foldRepeatedBlocks(collapseRuns(joined));
  return options.compact ? folded.replace(/^[ \t]+/gm, '') : folded;
}
