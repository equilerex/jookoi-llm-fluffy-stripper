import type { Options } from '../core/types';
import { computeOptimalK } from '../core/adaptive';
import { matchesAnyPin, splitLines, stripAnsi, truncate } from '../core/util';

const RX = {
  timestamp: /^\s*(?:\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?|\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\s+/,
  chromeVm: /^VM\d+\s+/,
  error: /\b(?:error|fatal|critical|exception|uncaught|unhandled|panic|traceback|refused|denied|timed? ?out|econn\w+|enoent|eaddrinuse|failed|failure)\b|\b[A-Za-z]+(?:Error|Exception)\b|\b[45]\d\d\s*\(|✖|❌/i,
  testFail: /^\s*(?:FAIL\b|✕|✗|×|●)|\bFAILED\b|AssertionError/,
  warn: /\b(?:warn(?:ing)?|deprecated)\b/i,
  frame: /^\s*(?:at\s+\S|File ".*", line \d+|[\w$.<>/-]*@\S+:\d+:\d+$|\d+:\s+0x[0-9a-f]+|in \S+(?: \(at .*\))?$)/,
  frameNoise: /node_modules|node:internal|<anonymous>|webpack|\/vite\/deps|chunk-\w+|zone\.js|react-dom|internal\/|\(native\)|site-packages|\/usr\/lib\/python/i,
  summary: /^\s*(?:Tests?|Test Suites?|Test Files|Snapshots?|Duration|Ran all test suites)\b.*[:\d]|\b\d+\s+(?:passed|failed|passing|failing|skipped|pending|errors?)\b/i,
  pass: /^\s*(?:✓|✔|√|PASS\b|ok\s)|\bPASSED\b|^\s*\.+\s*$/,
};

type LineKind = 'frame' | 'pass' | 'summary' | 'error' | 'warn' | 'info';

interface BlockLine { text: string; frame: boolean }
interface Block {
  kind: 'error' | 'warn' | 'summary' | 'info';
  count: number;
  lines: BlockLine[];
  pinned: boolean;
}

/** Keep the prefix before the first `:` or `=` verbatim; normalise only the variable tail. */
function dedupeKey(line: string): string {
  const normalise = (s: string) =>
    s.replace(/0x[0-9a-f]+/gi, '0x#')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{4,}/gi, '<id>')
      .replace(/\d+/g, '#');
  const sep = line.search(/[:=]/);
  if (sep < 0) return normalise(line);
  return line.slice(0, sep + 1) + normalise(line.slice(sep + 1));
}

const PINO_LEVELS: Record<number, string> = { 10: 'trace', 20: 'debug', 30: 'info', 40: 'warn', 50: 'error', 60: 'fatal' };
const STRUCTURED_DROP = new Set(['time', 'timestamp', 'ts', 't', '@timestamp', 'pid', 'hostname', 'v', 'name', 'level', 'severity', 'lvl', 'msg', 'message', 'event', 'err', 'error', 'stack', 'stack_trace']);

/** NDJSON logs (pino, winston, bunyan): turn each record into one `LEVEL message key=value` line. */
export function flattenStructuredLogs(lines: string[]): string[] | null {
  const nonEmpty = lines.filter((l) => l.trim());
  if (nonEmpty.length < 3) return null;
  const parsed = nonEmpty.map((l) => {
    const t = l.trim();
    if (!t.startsWith('{')) return null;
    try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null; }
    catch { return null; }
  });
  if (parsed.filter(Boolean).length / nonEmpty.length < 0.5) return null;

  const out: string[] = [];
  nonEmpty.forEach((raw, i) => {
    const rec = parsed[i];
    if (!rec) { out.push(raw); return; }
    const rawLevel = rec.level ?? rec.severity ?? rec.lvl;
    const level = typeof rawLevel === 'number' ? PINO_LEVELS[rawLevel] ?? String(rawLevel) : String(rawLevel ?? 'info');
    const message = String(rec.msg ?? rec.message ?? rec.event ?? '');
    const err = rec.err ?? rec.error;
    const errText = err && typeof err === 'object'
      ? String((err as Record<string, unknown>).message ?? (err as Record<string, unknown>).type ?? JSON.stringify(err))
      : err ? String(err) : '';
    const extras = Object.entries(rec)
      .filter(([k, v]) => !STRUCTURED_DROP.has(k) && (typeof v !== 'object' || v === null))
      .slice(0, 4)
      .map(([k, v]) => k + '=' + truncate(String(v), 40));
    out.push([level.toUpperCase(), message, errText && 'err=' + errText, ...extras].filter(Boolean).join(' '));
    const stack = (err && typeof err === 'object' ? (err as Record<string, unknown>).stack : undefined) ?? rec.stack ?? rec.stack_trace;
    if (typeof stack === 'string') out.push(...splitLines(stack).slice(1));
  });
  return out;
}

export function cleanLogs(text: string, options: Options, tests = false): string {
  const bias = options.bias;
  const followerLimit = tests ? 15 : 5;
  let lines = splitLines(stripAnsi(text)).map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '');
  const flattened = flattenStructuredLogs(lines);
  if (flattened) lines = flattened;

  const tidy = (l: string) => truncate(l.replace(RX.timestamp, '').replace(RX.chromeVm, ''), options.maxLen);
  const kindOf = (l: string): LineKind => {
    if (RX.frame.test(l)) return 'frame';
    if (tests && RX.pass.test(l)) return 'pass';
    if (RX.summary.test(l)) return 'summary';
    if (matchesAnyPin(l, options.pins)) return 'error';
    if (RX.error.test(l) || (tests && RX.testFail.test(l))) return 'error';
    if (RX.warn.test(l)) return 'warn';
    return 'info';
  };
  const kinds = lines.map(kindOf);
  const hasSignal = kinds.some((k) => k === 'error' || k === 'warn');
  const keepAllInfo = options.keepInfo || !hasSignal;

  const blocks: Block[] = [];
  const byKey = new Map<string, Block>();
  const taken = new Array<boolean>(lines.length).fill(false);
  const dropped = { pass: 0, info: 0, frames: 0, duplicates: 0, errors: 0, warnings: 0, capped: 0 };
  // Assigned inside the startBlock closure, so TypeScript must not narrow it to null.
  let current = null as Block | null;
  let followers = 0;

  const startBlock = (i: number, kind: Block['kind'], withPrev: boolean) => {
    const key = dedupeKey(tidy(lines[i]));
    if (kind !== 'summary' && byKey.has(key)) {
      byKey.get(key)!.count++;
      dropped.duplicates++;
      current = null;
      followers = 0;
      return;
    }
    const block: Block = { kind, count: 1, lines: [], pinned: matchesAnyPin(lines[i], options.pins) };
    if (withPrev && i > 0 && kinds[i - 1] === 'info' && !taken[i - 1]) {
      block.lines.push({ text: tidy(lines[i - 1]), frame: false });
      taken[i - 1] = true;
      dropped.info--;
    }
    block.lines.push({ text: tidy(lines[i]), frame: false });
    taken[i] = true;
    blocks.push(block);
    if (kind !== 'summary') byKey.set(key, block);
    current = block;
    followers = kind === 'summary' ? 0 : followerLimit;
  };

  for (let i = 0; i < lines.length; i++) {
    const k = kinds[i];
    if (k === 'pass') { dropped.pass++; continue; }
    if (k === 'error' || k === 'warn' || k === 'summary') { startBlock(i, k, true); continue; }
    if (k === 'frame') {
      if (current) current.lines.push({ text: lines[i], frame: true });
      else dropped.frames++;
      continue;
    }
    // Indented source echo under a frame (Python tracebacks) belongs to that frame.
    const last = current?.lines[current.lines.length - 1];
    if (current && last?.frame && /^\s{2,}\S/.test(lines[i])) { last.text += '\n' + lines[i]; continue; }
    if (keepAllInfo) { startBlock(i, 'info', false); followers = 0; continue; }
    if (current && followers > 0) { current.lines.push({ text: tidy(lines[i]), frame: false }); taken[i] = true; followers--; }
    else dropped.info++;
  }

  // Caps from Headroom: ~10 distinct errors (first and last always kept) and 5 warnings.
  const capBlocks = (kind: 'error' | 'warn', limit: number) => {
    const same = blocks.filter((b) => b.kind === kind && !b.pinned);
    if (same.length <= limit) return;
    const keep = new Set<Block>([same[0], same[same.length - 1], ...same.slice(1, Math.max(1, limit - 1))]);
    for (const b of same) {
      if (keep.has(b)) continue;
      blocks.splice(blocks.indexOf(b), 1);
      if (kind === 'error') dropped.errors++; else dropped.warnings++;
    }
  };
  capBlocks('error', Math.max(3, Math.round(10 * bias)));
  capBlocks('warn', Math.max(2, Math.round(5 * bias)));

  // Global line cap from the adaptive sizer. Lowest priority goes first, from the end.
  const cap = computeOptimalK(lines, bias, 10, 100);
  const lineCount = () => blocks.reduce((n, b) => n + b.lines.length, 0);
  const priority: Block['kind'][] = ['info', 'warn', 'error'];
  for (const kind of priority) {
    while (lineCount() > cap) {
      const idx = findLastIndex(blocks, (b) => b.kind === kind && !b.pinned && b !== blocks.find((x) => x.kind === 'error'));
      if (idx < 0) break;
      blocks.splice(idx, 1);
      dropped.capped++;
    }
  }

  const out: string[] = [];
  for (const block of blocks) {
    const rendered: string[] = [];
    let run: string[] = [];
    const flush = () => {
      if (!run.length) return;
      if (run.length <= 8) rendered.push(...run.map((f) => truncate(f, options.maxLen * 2)));
      else {
        let kept = 0;
        let collapsed = 0;
        run.forEach((f, idx) => {
          if ((idx < 3 || !RX.frameNoise.test(f)) && kept < 8) { rendered.push(truncate(f, options.maxLen * 2)); kept++; }
          else collapsed++;
        });
        if (collapsed) rendered.push('    […' + collapsed + ' frames collapsed]');
      }
      run = [];
    };
    for (const line of block.lines) {
      if (line.frame) run.push(line.text);
      else { flush(); rendered.push(line.text); }
    }
    flush();
    if (block.count > 1 && rendered.length) {
      const headIndex = rendered.findIndex((r) => !RX.frame.test(r));
      rendered[headIndex < 0 ? 0 : headIndex] += ' (×' + block.count + ')';
    }
    out.push(...rendered);
  }

  const notes: string[] = [];
  if (dropped.pass) notes.push(dropped.pass + ' passing lines');
  if (dropped.info > 0) notes.push(dropped.info + ' other lines');
  if (dropped.duplicates) notes.push(dropped.duplicates + ' duplicate blocks');
  if (dropped.errors) notes.push(dropped.errors + ' more distinct errors');
  if (dropped.warnings) notes.push(dropped.warnings + ' more distinct warnings');
  if (dropped.capped) notes.push(dropped.capped + ' blocks over the line budget');
  if (dropped.frames) notes.push(dropped.frames + ' orphan stack frames');
  const footer = notes.length ? '\n[stripped: ' + notes.join(', ') + ']' : '';
  const body = options.compact ? out.map((l) => l.replace(/^\s+/, '')) : out;
  return body.join('\n') + footer;
}

function findLastIndex<T>(arr: T[], pred: (x: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i;
  return -1;
}
