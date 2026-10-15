import { estimateTokens } from '../core/util';

const BIAS_STEPS = [1, 0.7, 0.5, 0.35, 0.25, 0.15];

/**
 * Fit-to-N-tokens: re-run the compressor with a lower bias until the output fits.
 * If the lowest bias still does not fit, keep the head and tail and say so.
 */
export async function fitToBudget(
  run: (bias: number) => Promise<string>,
  budgetTokens: number,
): Promise<{ output: string; bias: number; truncated: boolean }> {
  let output = '';
  let bias = 1;
  for (const step of BIAS_STEPS) {
    bias = step;
    output = await run(step);
    if (estimateTokens(output) <= budgetTokens) return { output, bias, truncated: false };
  }
  const chars = budgetTokens * 4;
  const head = Math.floor(chars * 0.6);
  const tail = Math.floor(chars * 0.3);
  const cut = output.length - head - tail;
  return {
    output: output.slice(0, head) + '\n[... ' + cut + ' chars truncated to fit ' + budgetTokens + ' tokens ...]\n' + output.slice(-tail),
    bias,
    truncated: true,
  };
}
