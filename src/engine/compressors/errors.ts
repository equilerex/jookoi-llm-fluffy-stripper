import type { Options } from '../core/types';
import { isHard, matchesAnyPin, splitLines, stripAnsi, truncate } from '../core/util';

/**
 * Frontend error cascade -> root cause.
 * Splits a console dump into error entries, merges duplicates and `Caused by` chains, ranks the
 * entries by how likely each is the origin, and prints the root first with the rest as follow-ons.
 * Heuristics only; they are described in the output so a wrong guess is easy to spot.
 */

interface Frame {
  fn: string;
  file: string;
  line: string;
  app: boolean;
  raw: string;
}
interface Entry {
  index: number;
  head: string;
  type: string;
  message: string;
  frames: Frame[];
  components: string[];
  injectorChain: string[];
  cause?: Entry;
  code?: string;
  docs?: string;
  count: number;
  role: 'error' | 'warning' | 'note';
  score: number;
  fingerprint: string;
}

const PREFIX = /^(?:VM\d+|\S+\.(?:js|ts|tsx|jsx|vue|mjs):\d+)\s+/;
const ENTRY_START =
  /^(?:\s*\[?\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?\]?\s+)?(?:Uncaught\b|ERROR\b|Error:|[A-Za-z$ɵ]*(?:Error|Exception|NotFound)\b\s*[:(]|\[Vue warn\]|Warning:|An error occurred in|The above error occurred|Unhandled|Minified React error|Caused by:|Hydration failed|Failed to load resource|\[\w+\] (?:Internal )?[Ee]rror)/;
const FRAME =
  /^\s*at\s+(?:(.+?)\s+\()?((?:https?:\/\/|file:\/\/|webpack|[\w@./~-]+)[^\s)]*?):(\d+)(?::\d+)?\)?\s*$|^\s*([\w$.<>/-]*)@(\S+):(\d+):\d+$/;
const LIBRARY =
  /node_modules|node:internal|react-dom|react\.development|zone\.js|@angular\/|chunk-\w+|webpack\/bootstrap|vue\.runtime|\/vite\/deps|<anonymous>|\(native\)/i;
const SYMPTOM =
  /Cannot read propert(?:y|ies) of (?:undefined|null)|undefined is not an object|is not a function|is not iterable|There was an error while hydrating|Minified React error #(?:423|425)\b|Maximum update depth/i;
const NETWORK =
  /Failed to load resource|net::ERR_|\b(?:404|401|403|500)\b.*\(|NetworkError|Failed to fetch/i;
const ROOTISH =
  /NullInjectorError|\bNG0\d{3,4}\b|Hydration failed|ChunkLoadError|SyntaxError|ReferenceError|is not defined|Minified React error #418|Invalid hook call|Objects are not valid as a React child/;

function stripLinePrefix(line: string): string {
  return line.replace(PREFIX, '').trim();
}

function parseFrame(line: string): Frame | null {
  const m = FRAME.exec(line);
  if (!m) return null;
  const fn = (m[1] ?? m[4] ?? '').trim();
  const file = m[2] ?? m[5] ?? '';
  const lineNo = m[3] ?? m[6] ?? '';
  return { fn, file, line: lineNo, app: !LIBRARY.test(line), raw: line.trim() };
}

function splitHead(head: string): { type: string; message: string } {
  let h = head
    .replace(/^\s*\[?\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?\]?\s+/, '')
    .replace(/^Uncaught\s+(?:\(in promise\)\s+)?/, '')
    .replace(/^ERROR\s+/, '')
    .replace(/^Caused by:\s*/, '');
  const m = /^([A-Za-z$ɵ.]*(?:Error|Exception|NotFound))\s*:\s*(.*)$/.exec(h);
  if (m) return { type: m[1] ?? '', message: m[2] ?? '' };
  if (/^\[Vue warn\]/.test(h))
    return { type: 'VueWarn', message: h.replace(/^\[Vue warn\]:?\s*/, '') };
  if (/^Warning:/.test(h)) return { type: 'ReactWarning', message: h.replace(/^Warning:\s*/, '') };
  h = h.replace(/^Error:\s*/, '');
  return { type: 'Log', message: h };
}

function template(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/0x[0-9a-f]+/gi, '0x#')
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '"…"')
    .replace(/\d+/g, '#');
}

function parseEntries(lines: string[]): Entry[] {
  const entries: Entry[] = [];
  let current: Entry | null = null;
  let lastMain: Entry | null = null;
  lines.forEach((raw) => {
    const line = stripLinePrefix(raw);
    if (!line) return;
    if (ENTRY_START.test(line)) {
      const { type, message } = splitHead(line);
      const entry: Entry = {
        index: entries.length,
        head: line,
        type,
        message,
        frames: [],
        components: [],
        injectorChain: [],
        count: 1,
        role: 'error',
        score: 0,
        fingerprint: '',
      };
      if (/^(?:\[Vue warn\]|Warning:)/.test(line) && !/Unhandled error/.test(line))
        entry.role = 'warning';
      const noteMatch = /(?:The above error occurred in|An error occurred in) the <(\w+)>/.exec(
        line,
      );
      if (noteMatch) {
        entry.role = 'note';
        entry.components.push(noteMatch[1] ?? '');
      }
      if (/^Caused by:/.test(line) && lastMain) {
        let tail = lastMain;
        while (tail.cause) tail = tail.cause;
        tail.cause = entry;
        current = entry;
        return;
      }
      entries.push(entry);
      current = entry;
      if (entry.role !== 'note') lastMain = entry;
      return;
    }
    if (!current) return;
    const vueComponent = /^\s*at <(\w+)/.exec(line);
    if (vueComponent) {
      current.components.push(vueComponent[1] ?? '');
      return;
    }
    const frame = parseFrame(line);
    if (frame) {
      if (current.role === 'note' && frame.fn) current.components.push(frame.fn);
      else current.frames.push(frame);
    }
  });

  for (const e of entries) {
    const text = e.head + ' ' + e.message;
    const inj = /\[([\w$ɵ]+(?:\s*->\s*[\w$ɵ]+)+)\]/.exec(text);
    if (inj) e.injectorChain = (inj[1] ?? '').split(/\s*->\s*/).map((s) => s.replace(/^_/, ''));
    const ng = /\bNG0\d{3,4}\b/.exec(text);
    if (ng) {
      e.code = ng[0];
      e.docs = 'https://angular.dev/errors/' + ng[0];
    }
    const react = /Minified React error #(\d+)(?:;\s*visit (\S+))?/.exec(text);
    if (react) {
      e.code = '#' + react[1];
      e.docs = react[2] ?? 'https://react.dev/errors/' + react[1];
    }
    const appFrames = e.frames
      .filter((f) => f.app)
      .slice(0, 3)
      .map((f) => f.file.split('/').pop() + ':' + f.fn);
    e.fingerprint = e.type + '|' + template(e.message) + '|' + appFrames.join(',');
  }
  return entries;
}

function rank(entries: Entry[]): void {
  const firstError = entries.find((e) => e.role === 'error');
  for (const e of entries) {
    let s = 0;
    if (e.role === 'warning') s -= 3;
    if (e.role === 'note') s -= 5;
    if (e === firstError) s += 3;
    if (e.frames.some((f) => f.app)) s += 2;
    else if (e.frames.length) s -= 1;
    if (ROOTISH.test(e.head)) s += 2;
    if (SYMPTOM.test(e.head)) s -= 3;
    if (NETWORK.test(e.head)) s -= 2;
    if (e.injectorChain.length) s += 2;
    if (e.cause) s += 1;
    e.score = s;
  }
}

function describe(e: Entry, compact: boolean): string[] {
  const count = e.count > 1 ? ' (×' + e.count + ')' : '';
  const out = [truncate((e.type === 'Log' ? '' : e.type + ': ') + e.message, 300) + count];
  if (e.code && !e.message.includes(e.code)) out[0] += ' [' + e.code + ']';
  let tail: Entry | undefined = e.cause;
  while (tail) {
    out.push(
      'caused by: ' + truncate((tail.type === 'Log' ? '' : tail.type + ': ') + tail.message, 300),
    );
    tail = tail.cause;
  }
  if (e.injectorChain.length) {
    const chain = e.injectorChain;
    out.push(
      'injector path: ' +
        chain.join(' -> ') +
        '  (missing/failing: ' +
        chain[chain.length - 1] +
        ', requested from: ' +
        chain[0] +
        ')',
    );
  }
  if (e.components.length)
    out.push(
      'component stack (inner to outer): ' + [...new Set(e.components)].slice(0, 8).join(' < '),
    );
  const app = e.frames.filter((f) => f.app).slice(0, 3);
  if (app.length)
    out.push(
      'first app frames: ' +
        app.map((f) => (f.fn || '<anonymous>') + ' ' + f.file + ':' + f.line).join(' | '),
    );
  else if (e.frames.length)
    out.push('only library frames (first: ' + truncate(e.frames[0]!.raw, 120) + ')');
  if (e.docs) out.push('docs: ' + e.docs);
  return compact ? [out.join(' ; ')] : out;
}

const FOLLOW_ON_AT_HARD = 5;

/** Returns null when the input does not look like a cascade (fewer than two distinct entries). */
export function findRootCause(text: string, options: Options): string | null {
  const entries = parseEntries(splitLines(stripAnsi(text)));
  if (entries.length < 2) return null;

  const byFingerprint = new Map<string, Entry>();
  const distinct: Entry[] = [];
  for (const e of entries) {
    const seen = byFingerprint.get(e.fingerprint);
    if (seen && e.role !== 'note') {
      seen.count++;
      seen.components.push(...e.components);
      continue;
    }
    if (e.role === 'note' && distinct.length) {
      const target = [...distinct].reverse().find((d) => d.role !== 'note');
      if (target) {
        target.components.push(...e.components);
        continue;
      }
    }
    byFingerprint.set(e.fingerprint, e);
    distinct.push(e);
  }
  const candidates = distinct.filter((e) => e.role !== 'note');
  if (candidates.length < 2) return null;
  rank(candidates);
  const ordered = [...candidates].sort((a, b) => b.score - a.score || a.index - b.index);
  const root = ordered[0]!;
  const rest = candidates.filter((e) => e !== root);

  const out: string[] = [];
  out.push(
    'ROOT CAUSE (best guess of ' +
      candidates.length +
      ' distinct errors, ' +
      entries.length +
      ' raw entries)',
  );
  describe(root, options.compact).forEach((l) => out.push('  ' + l));
  out.push('FOLLOW-ON (' + rest.length + ', in order of appearance)');
  const hidden = isHard(options.bias)
    ? rest.filter((e, i) => i >= FOLLOW_ON_AT_HARD && !matchesAnyPin(e.head, options.pins))
    : [];
  for (const e of rest) {
    if (hidden.includes(e)) continue;
    const label =
      e.role === 'warning'
        ? 'warn'
        : SYMPTOM.test(e.head)
          ? 'symptom'
          : NETWORK.test(e.head)
            ? 'network'
            : 'error';
    out.push('  - [' + label + '] ' + describe(e, true)[0]);
  }
  if (hidden.length) {
    out.push('  - … ' + hidden.length + ' more');
    options.report?.('follow-on error', hidden.length);
  }
  const repeated = entries.length - distinct.length;
  if (repeated > 0) options.report?.('repeated message', repeated);
  const report = out.join('\n').toLowerCase();
  const kept = splitLines(stripAnsi(text)).filter(
    (line) => matchesAnyPin(line, options.pins) && !report.includes(line.trim().toLowerCase()),
  );
  if (kept.length) out.push('KEPT LINES', ...kept.map((line) => '  ' + line.trim()));
  out.push(
    '[ranking: earliest error, in-app frame, known root patterns raise a score; "Cannot read properties of undefined", hydration follow-ups, network noise and warnings lower it]',
  );
  return out.join('\n');
}
