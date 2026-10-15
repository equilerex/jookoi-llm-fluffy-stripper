import type { Kind, Options } from './types';
import { detect } from './detect';
import { compressEmbeddedJson, isMixed, splitIntoSections } from './mixed';
import { cleanLogs, flattenStructuredLogs } from '../compressors/logs';
import { trimJson } from '../compressors/json';
import { cleanSearch } from '../compressors/search';
import { cleanDiff } from '../compressors/diff';
import { cleanConfig } from '../compressors/config';
import { cleanTabular } from '../compressors/tabular';
import { cleanHtml } from '../compressors/html';
import { cleanText } from '../compressors/text';
import { codeSkeleton } from '../compressors/code';
import { findRootCause } from '../compressors/errors';
import { elideDenseLines, hasDenseLines } from '../compressors/dense';
import { extractShape } from '../tools/shape';
import { runDeobfuscate } from '../tools/deobfuscate';
import { redactSecrets } from '../filters/redact';
import { fitToBudget } from '../filters/budget';
import { estimateTokens, splitLines } from './util';

export type ModeId = 'auto' | Kind | 'shape' | 'deobfuscate';

export interface PipelineOptions extends Options {
  redact: boolean;
  budgetTokens: number | null;
  /** Format code tool: also rename mangled identifiers with Wakaru (loaded from a CDN). */
  smartRename?: boolean;
}

export interface PipelineResult {
  output: string;
  /** What the router decided, for display ("logs", "json + text", ...). */
  detected: string;
  notes: string[];
}

/** Kinds where a longer pretty-printed result is expected and must not be rejected as "bigger". */
const EXPANDS_ON_PURPOSE = new Set<string>(['json', 'html', 'code', 'shape', 'deobfuscate']);

async function runKind(kind: Kind, text: string, o: PipelineOptions): Promise<string> {
  switch (kind) {
    case 'logs': return cleanLogs(text, o, false);
    case 'tests': return cleanLogs(text, o, true);
    case 'json': return trimJson(text, o);
    case 'search': return cleanSearch(text, o);
    case 'diff': return cleanDiff(text, o);
    case 'config': return cleanConfig(text, o);
    case 'tabular': return cleanTabular(text, o);
    case 'html': return cleanHtml(text, o);
    case 'code': return codeSkeleton(text, o);
    case 'errors': return findRootCause(text, o) ?? cleanLogs(text, o, false);
    case 'text': return cleanText(text, o);
  }
}

/** Run one compressor with the safety net: never empty, never larger (where shrinking is the point). */
async function guarded(kind: Kind, text: string, o: PipelineOptions): Promise<string> {
  try {
    const dense = kind !== 'json' && hasDenseLines(text) ? elideDenseLines(text) : text;
    const out = await runKind(kind, dense, o);
    if (!out.trim()) return text;
    if (!EXPANDS_ON_PURPOSE.has(kind) && out.length > dense.length) return dense;
    return out;
  } catch {
    return text;
  }
}

/** Auto: split a mixed paste into sections, detect each, route to its compressor, rejoin. */
async function auto(text: string, o: PipelineOptions): Promise<{ output: string; detected: string }> {
  const whole = detect(text);
  const lines = splitLines(text);
  const structuredLogs = flattenStructuredLogs(lines) !== null;
  const mixed = !structuredLogs && whole.kind !== 'json' && whole.kind !== 'diff' && whole.kind !== 'html' && whole.kind !== 'passthrough' && isMixed(text);

  if (!mixed) {
    if (whole.kind === 'passthrough') return { output: text, detected: 'git status (kept as is)' };
    const prepared = whole.kind === 'logs' || whole.kind === 'tests' || whole.kind === 'text' ? compressEmbeddedJson(text, o) : text;
    return { output: await guarded(structuredLogs ? 'logs' : whole.kind, prepared, o), detected: structuredLogs ? 'structured logs' : whole.kind };
  }

  const sections = splitIntoSections(text);
  const parts: string[] = [];
  const kinds = new Set<string>();
  for (const s of sections) {
    if (s.kind === 'fence') {
      const out = await guarded(s.lang && /^(?:json)$/i.test(s.lang) ? 'json' : 'code', s.text, o);
      parts.push('```' + (s.lang ?? '') + '\n' + out + '\n```');
      kinds.add('code');
    } else if (s.kind === 'json') {
      parts.push(await guarded('json', s.text, o));
      kinds.add('json');
    } else if (s.kind === 'search') {
      parts.push(await guarded('search', s.text, o));
      kinds.add('search');
    } else {
      const d = detect(s.text);
      if (d.kind === 'passthrough') { parts.push(s.text); continue; }
      const kind: Kind = d.kind;
      parts.push(await guarded(kind, kind === 'logs' || kind === 'tests' || kind === 'text' ? compressEmbeddedJson(s.text, o) : s.text, o));
      kinds.add(kind);
    }
  }
  return { output: parts.join('\n\n'), detected: 'mixed: ' + [...kinds].join(' + ') };
}

async function runMode(mode: ModeId, text: string, o: PipelineOptions): Promise<{ output: string; detected: string }> {
  switch (mode) {
    case 'auto': return auto(text, o);
    case 'shape': return { output: await extractShape(text, o), detected: 'shape' };
    case 'deobfuscate': return { output: await runDeobfuscate(text, o), detected: 'deobfuscate' };
    default: return { output: await guarded(mode, text, o), detected: mode };
  }
}

export async function runPipeline(mode: ModeId, input: string, o: PipelineOptions): Promise<PipelineResult> {
  const notes: string[] = [];
  let text = input;
  if (!text.trim()) return { output: '', detected: '', notes };

  if (o.redact) {
    const r = redactSecrets(text);
    text = r.text;
    if (r.count) notes.push('redacted ' + r.count + ' secret/PII value(s): ' + r.kinds.join(', '));
  }

  // Tools that are not size reducers ignore pins/bias/budget.
  if (mode === 'shape' || mode === 'deobfuscate') {
    const r = await runMode(mode, text, o);
    return { ...r, notes };
  }

  let detected = '';
  const run = async (bias: number) => {
    const r = await runMode(mode, text, { ...o, bias });
    detected = r.detected;
    return r.output;
  };

  if (o.budgetTokens && estimateTokens(await run(1)) > o.budgetTokens) {
    const fit = await fitToBudget(run, o.budgetTokens);
    notes.push('fit to ' + o.budgetTokens + ' tokens' + (fit.bias < 1 ? ' at strength ' + fit.bias : '') + (fit.truncated ? ' (hard truncated)' : ''));
    return { output: fit.output, detected, notes };
  }
  return { output: await run(1), detected, notes };
}
