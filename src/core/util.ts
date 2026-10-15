export const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export const stripAnsi = (s: string): string => s.replace(ANSI, '');

export function estimateTokens(s: string): number {
  return s ? Math.max(1, Math.ceil(s.length / 4)) : 0;
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…[+' + (s.length - n) + ']' : s;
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
