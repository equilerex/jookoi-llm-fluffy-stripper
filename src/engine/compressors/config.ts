import type { Options } from '../core/types';
import { isHard, isLight, matchesAnyPin, shorten, splitLines } from '../core/util';
import { collapseRuns, foldRepeatedBlocks } from '../core/lossless';

/** Block keys that are pure server bookkeeping in `kubectl get -o yaml` output. */
const K8S_NOISE_BLOCKS = ['managedFields'];
const K8S_NOISE_LINES =
  /^\s*(?:creationTimestamp|resourceVersion|uid|generation|selfLink|observedGeneration):/;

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
    if (m && keys.includes(m[2] ?? '')) {
      skipIndent = (m[1] ?? '').length;
      continue;
    }
    out.push(line);
  }
  return out;
}

const LIST_ITEMS = 10;
const BLOCK_LINES = 10;

/** Line numbers inside a YAML block (`key: |`) or a TOML multi-line string. They are content. */
function textBlockLines(lines: string[]): Set<number> {
  const inside = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const quote = /=\s*("""|''')/.exec(line)?.[1];
    if (quote && line.split(quote).length === 2) {
      while (++i < lines.length && !lines[i]!.includes(quote)) inside.add(i);
      inside.add(i);
    } else if (/(?::|-)\s+[|>][+-]?\d*\s*(?:#.*)?$/.test(line)) {
      const indent = line.length - line.trimStart().length;
      while (
        i + 1 < lines.length &&
        (!lines[i + 1]!.trim() || lines[i + 1]!.length - lines[i + 1]!.trimStart().length > indent)
      )
        inside.add(++i);
    }
  }
  return inside;
}

/** Hard: long lists of plain values and long text blocks keep their start. */
function shortenLongParts(lines: string[], options: Options): string[] {
  const inside = textBlockLines(lines);
  const out: string[] = [];
  const isItem = (line: string | undefined, indent: string) =>
    line !== undefined && line.startsWith(indent + '- ') && !/^\s*-\s+[\w.-]+:(?:\s|$)/.test(line);
  for (let i = 0; i < lines.length;) {
    const indent = /^\s*/.exec(lines[i]!)![0];
    let end = i;
    if (inside.has(i)) while (inside.has(end)) end++;
    else while (isItem(lines[end], indent)) end++;
    const run = lines.slice(i, Math.max(end, i + 1));
    const limit = inside.has(i) ? BLOCK_LINES : LIST_ITEMS;
    if (run.length <= limit) out.push(...run);
    else {
      const kept = run.filter((l, n) => n < limit / 2 || matchesAnyPin(l, options.pins));
      const left = run.length - kept.length;
      out.push(...kept, indent + '# … ' + left + ' more');
      options.report?.(inside.has(i) ? 'text line' : 'list item', left);
    }
    i += run.length;
  }
  return out.map((line) => shorten(line, options.maxLen, options.pins));
}

/** YAML/TOML/INI. Light drops blank lines, Normal comments and repeats, Hard long lists and texts. */
export function cleanConfig(text: string, options: Options): string {
  let lines = splitLines(text);
  const isYaml = /^\s*[\w.-]+:\s/m.test(text) && !/^\s*\[[\w.-]+\]\s*$/m.test(text);
  const report = (what: string, count: number) => count > 0 && options.report?.(what, count);

  if (isYaml && /^apiVersion:/m.test(text) && /^kind:/m.test(text)) {
    const before = lines.length;
    lines = dropYamlBlocks(lines, K8S_NOISE_BLOCKS).filter((l) => !K8S_NOISE_LINES.test(l));
    report('kubectl bookkeeping line', before - lines.length);
  }
  const inside = textBlockLines(lines);
  const light = isLight(options.bias);
  let blank = 0;
  let comments = 0;
  lines = lines.filter((line, i) => {
    if (inside.has(i)) return true;
    if (!line.trim()) {
      blank++;
      return false;
    }
    const isComment = /^\s*#/.test(line) || (!isYaml && /^\s*;/.test(line));
    if (light || !isComment || matchesAnyPin(line, options.pins)) return true;
    comments++;
    return false;
  });
  report('blank line', blank);
  report('comment', comments);
  if (light) return lines.map((line) => line.trimEnd()).join('\n');

  if (isHard(options.bias)) lines = shortenLongParts(lines, options);
  const folded = foldRepeatedBlocks(collapseRuns(lines.join('\n')));
  report('repeated line', lines.length - splitLines(folded).length);
  // Without its indentation YAML means something else.
  return options.compact && !isYaml ? folded.replace(/^[ \t]+/gm, '') : folded;
}
