import { estimateTokens, type CleanResult } from '../engine';

type Done = Extract<CleanResult, { status: 'done' }>;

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

function part(text: string, className = ''): HTMLElement {
  const element = document.createElement('span');
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

/** Everything here describes the text on screen, which is also what Copy copies. */
export function reportParts(
  source: string,
  result: Done,
  tokenLimit: number | null,
): HTMLElement[] {
  const removed = [...result.removed]
    .sort((a, b) => b.count - a.count)
    .map(({ what, count }) => countOf(count, what));
  const shorter = result.text.length < source.length;
  return [
    result.unchanged
      ? part('Nothing to remove', 'strong')
      : part(sizeChange(source.length, result.text.length), shorter ? 'saved' : 'strong'),
    part('~' + estimateTokens(result.text).toLocaleString() + ' tokens'),
    ...(removed.length ? [part('Removed: ' + removed.join(', '), 'muted')] : []),
    ...(result.secretsHidden
      ? [part(countOf(result.secretsHidden, 'secret') + ' hidden', 'chip')]
      : []),
    ...(result.cutToFit
      ? [part('Cut in the middle to fit ' + tokenLimit + ' tokens', 'chip')]
      : []),
    ...result.messages.map((message) => part(message, 'muted')),
  ];
}
