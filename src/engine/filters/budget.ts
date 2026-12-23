import { estimateTokens, matchesAnyPin, splitLines } from '../core/util';

const STEPS = [0.7, 0.5, 0.35, 0.25, 0.15];
const CHARS_PER_TOKEN = 4;

/** Drops the middle, whole lines where possible. Lines with a keep term stay while they fit. */
function cutMiddle(text: string, budgetTokens: number, pins: string[]): string {
  const marker = (chars: number) =>
    '[... ' + chars + ' chars truncated to fit ' + budgetTokens + ' tokens ...]';
  const room = budgetTokens * CHARS_PER_TOKEN - marker(text.length).length - 4;
  if (room <= 0) return text.slice(0, budgetTokens * CHARS_PER_TOKEN);

  const kept: string[] = [];
  let keptChars = 0;
  if (pins.length) {
    for (const line of splitLines(text)) {
      if (!matchesAnyPin(line, pins) || keptChars + line.length + 1 > room * 0.6) continue;
      kept.push(line);
      keptChars += line.length + 1;
    }
  }
  const free = room - keptChars;
  const atLine = (at: number, from: number, to: number) => {
    const end = text.lastIndexOf('\n', at);
    return end >= from && end <= to ? end : at;
  };
  const headEnd = atLine(Math.floor(free * 0.65), Math.floor(free * 0.4), text.length);
  const tailStart = text.length - (free - Math.floor(free * 0.65));
  const nextLine = text.indexOf('\n', tailStart);
  const tailAt = nextLine >= 0 && nextLine - tailStart < free * 0.15 ? nextLine + 1 : tailStart;
  const head = text.slice(0, headEnd);
  const tail = text.slice(tailAt);
  const middle = kept.filter((line) => !head.includes(line) && !tail.includes(line));
  return [head, marker(tailAt - headEnd), ...middle, tail].join('\n');
}

/**
 * Fit to N tokens: run the cleaner with less and less strength until the output fits.
 * Call it when full strength is already known to be too long. If nothing fits, the middle is cut.
 */
export async function fitToBudget(
  run: (strength: number) => Promise<string>,
  budgetTokens: number,
  pins: string[] = [],
): Promise<{ output: string; bias: number; truncated: boolean }> {
  let output = '';
  let bias = 1;
  for (const step of STEPS) {
    bias = step;
    output = await run(step);
    if (estimateTokens(output) <= budgetTokens) return { output, bias, truncated: false };
  }
  return { output: cutMiddle(output, budgetTokens, pins), bias, truncated: true };
}
