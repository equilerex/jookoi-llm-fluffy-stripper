import { estimateTokens } from './core/util';
import type { CleanResult, Detection, SourceTypeId } from './contract';
import { SOURCE_TYPES } from './sources/registry';

/** The sentences every UI shows, so the standalone app and its ports read the same. */

type Done = Extract<CleanResult, { status: 'done' }>;
type WrongType = Extract<CleanResult, { status: 'wrong-type' }>;

const LABELS = new Map(SOURCE_TYPES.map((type) => [type.id, type.label]));

/** `Config (YAML, TOML, INI)` gives `Config`. */
export const shortLabel = (id: SourceTypeId): string =>
  (LABELS.get(id) ?? id).replace(/ [(/].*$/, '');

/** The Auto option of the type control, with what was found. */
export function autoLabel(detection: Detection | null): string {
  if (!detection) return 'Auto';
  if (detection.source !== 'mixed') return 'Auto: ' + shortLabel(detection.source);
  return 'Auto: Mixed (' + (detection.parts ?? []).map(shortLabel).join(', ') + ')';
}

/** What to say about a type that cannot be read, and the label of the button that fixes it. */
export function wrongTypeNotice(result: WrongType): { message: string; fix: string } {
  const found = result.detection.source;
  const chosen = shortLabel(result.source);
  if (found === 'mixed' || found === 'text' || found === result.source)
    return { message: `This cannot be read as ${chosen}.`, fix: 'Use Auto' };
  return {
    message: `This looks like ${shortLabel(found)}, not ${chosen}.`,
    fix: 'Use ' + shortLabel(found),
  };
}

const ENDS_IN_ES = /(?:s|x|sh|ch)$/;

/** `(2, 'long text (cut)')` gives `2 long texts (cut)`. */
export function countOf(count: number, what: string): string {
  const [, noun = what, suffix = ''] = /^(.*?)( \(.*\))?$/.exec(what) ?? [];
  const plural = count === 1 ? noun : noun + (ENDS_IN_ES.test(noun) ? 'es' : 's');
  return count.toLocaleString() + ' ' + plural + suffix;
}

export function sizeChange(before: number, after: number): string {
  if (after === before) return 'Same length';
  const percent = Math.round(Math.abs(1 - after / before) * 100);
  return (percent || 'Less than 1') + '% ' + (after < before ? 'smaller' : 'longer');
}

export interface ReportPart {
  text: string;
  kind: 'saved' | 'strong' | 'plain' | 'muted' | 'chip';
}

/** Everything here describes the text on screen, which is also what Copy copies. */
export function reportParts(source: string, result: Done, tokenLimit: number | null): ReportPart[] {
  const parts: ReportPart[] = [];
  const add = (kind: ReportPart['kind'], text: string) => parts.push({ kind, text });
  const shorter = result.text.length < source.length;
  if (result.unchanged) add('strong', 'Nothing to remove');
  else add(shorter ? 'saved' : 'strong', sizeChange(source.length, result.text.length));
  add('plain', '~' + estimateTokens(result.text).toLocaleString() + ' tokens');
  if (result.removed.length) {
    const removed = [...result.removed].sort((a, b) => b.count - a.count);
    add('muted', 'Removed: ' + removed.map(({ what, count }) => countOf(count, what)).join(', '));
  }
  if (result.secretsHidden) add('chip', countOf(result.secretsHidden, 'secret') + ' hidden');
  if (result.cutToFit) add('chip', 'Cut in the middle to fit ' + tokenLimit + ' tokens');
  for (const message of result.messages) add('muted', message);
  return parts;
}
