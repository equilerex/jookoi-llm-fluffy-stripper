// ESC (0x1b) is the point: this matches terminal colour codes.
// eslint-disable-next-line no-control-regex
export const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export const stripAnsi = (s: string): string => s.replace(ANSI, '');

export function estimateTokens(s: string): number {
  return s ? Math.max(1, Math.ceil(s.length / 4)) : 0;
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…[+' + (s.length - n) + ']' : s;
}

/**
 * The three levels as cleaners see them. A token limit lowers `bias`, so a Light result moves
 * through Normal to Hard before anything is cut off.
 */
export const isLight = (bias: number): boolean => bias > 1;
export const isHard = (bias: number): boolean => bias < 0.75;

/** `truncate`, except that text with a keep term stays whole. */
export function shorten(s: string, limit: number, pins: string[]): string {
  return s.length > limit && !matchesAnyPin(s, pins) ? truncate(s, limit) : s;
}

export const splitLines = (s: string): string[] => s.split(/\r?\n/);

export function matchesAnyPin(text: string, pins: string[]): boolean {
  if (!pins.length) return false;
  const lower = text.toLowerCase();
  return pins.some((p) => lower.includes(p));
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Stable 32-bit FNV-1a with a seed so two seeds give a 64-bit fingerprint. */
export function fnv32(s: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function looksLikeJson(text: string): boolean {
  const t = text.trim();
  if (!/^[[{]/.test(t)) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

/** `git status` output is short and every line matters, so it is never shortened. */
export function isGitStatus(text: string): boolean {
  const first = text.trimStart().split('\n', 1)[0] ?? '';
  return (
    /^(?:On branch |HEAD detached (?:at|from) )/.test(first) &&
    /^(?:Changes to be committed:|Changes not staged for commit:|Untracked files:|Unmerged paths:)/m.test(
      text,
    )
  );
}
