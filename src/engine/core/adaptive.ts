import { fnv32 } from './util';

/**
 * Adaptive sizing from Headroom's adaptive_sizer.py: decide how many items to keep from
 * the data itself. Items must be in importance order.
 *  1. small input keeps everything,
 *  2. near-duplicates are clustered with a 64-bit SimHash,
 *  3. a curve of unique word bigrams is built as items are added,
 *  4. the Kneedle knee of that curve is the point where more items add little new information.
 * The zlib cross-check from the original is omitted (CompressionStream is async).
 */
export function computeOptimalK(items: string[], bias = 1, minK = 3, maxK?: number): number {
  const n = items.length;
  const max = maxK ?? n;
  if (n <= 8) return Math.min(n, max);

  const unique = countUniqueSimhash(items);
  if (unique <= 3) return Math.min(Math.max(minK, unique), max);

  const seen = new Set<string>();
  const curve: number[] = [];
  for (const item of items) {
    const words = item.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      for (let i = 0; i < words.length - 1; i++) seen.add(words[i] + '\u0000' + words[i + 1]);
    } else {
      seen.add((words[0] ?? '') + '\u0000');
    }
    curve.push(seen.size);
  }

  const diversity = unique / n;
  const diverseK = Math.max(minK, Math.floor(n * (0.3 + 0.7 * diversity)));
  let knee = findKnee(curve);
  if (knee === null) knee = diverseK;
  else if (diversity > 0.7) knee = Math.max(knee, diverseK);

  const k = Math.min(Math.max(minK, Math.floor(knee * bias)), max);
  return Math.max(minK, Math.min(k, max));
}

export function findKnee(curve: number[]): number | null {
  const n = curve.length;
  if (n < 3) return null;
  const first = curve[0]!;
  const last = curve[n - 1]!;
  if (last === first) return 1;
  let bestIndex = 0;
  let bestGap = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const y = (curve[i]! - first) / (last - first);
    if (y - x > bestGap) {
      bestGap = y - x;
      bestIndex = i;
    }
  }
  return bestGap < 0.05 ? null : bestIndex + 1;
}

function popcount32(v: number): number {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function simhash(text: string): [number, number] {
  const lower = text.toLowerCase();
  const sums = new Array<number>(64).fill(0);
  const grams = Math.max(1, lower.length - 3);
  for (let i = 0; i < grams; i++) {
    const gram = lower.slice(i, i + 4);
    const hashes = [fnv32(gram, 0), fnv32(gram, 0x9e3779b9)];
    for (let word = 0; word < 2; word++) {
      for (let bit = 0; bit < 32; bit++)
        sums[word * 32 + bit] =
          (sums[word * 32 + bit] ?? 0) + (((hashes[word] ?? 0) >>> bit) & 1 ? 1 : -1);
    }
  }
  const out: [number, number] = [0, 0];
  for (let word = 0; word < 2; word++) {
    let v = 0;
    for (let bit = 0; bit < 32; bit++) if ((sums[word * 32 + bit] ?? 0) > 0) v |= 1 << bit;
    out[word] = v >>> 0;
  }
  return out;
}

/** Greedy SimHash clustering, Hamming distance <= 3. Large inputs are sampled to bound the cost. */
export function countUniqueSimhash(items: string[]): number {
  const cap = 1500;
  const stride = items.length > cap ? items.length / cap : 1;
  const reps: [number, number][] = [];
  let sampled = 0;
  for (let i = 0; i < items.length; i += stride) {
    sampled++;
    const h = simhash(items[Math.floor(i)]!);
    const matched = reps.some((r) => popcount32(r[0] ^ h[0]) + popcount32(r[1] ^ h[1]) <= 3);
    if (!matched) reps.push(h);
  }
  return Math.round((reps.length / sampled) * items.length);
}
