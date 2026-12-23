import type {
  CleanRequest,
  CleanResult,
  Detection,
  Level,
  OutputId,
  Removal,
  SourceTypeId,
} from './contract';
import { elideDenseLines, hasDenseLines } from './compressors/dense';
import { detect, detectSingle, splitMixed } from './core/detect';
import { compressEmbeddedJson } from './core/mixed';
import { estimateTokens, isLight } from './core/util';
import { fitToBudget } from './filters/budget';
import { redactSecrets } from './filters/redact';
import { sourceType } from './sources/registry';
import {
  ConversionError,
  type CleanerOptions,
  type OutputDefinition,
  type SourceType,
} from './sources/source-type';

/** `bias` is how much a cleaner keeps, `maxLen` where it cuts a long text value. */
const LEVELS: Record<Level, { bias: number; maxLen: number }> = {
  light: { bias: 2, maxLen: Infinity },
  normal: { bias: 1, maxLen: 200 },
  hard: { bias: 0.5, maxLen: 120 },
};

/** Above this, a detected type is trusted over a manual choice that changed nothing. */
const SURE = 0.8;

const MAY_CONTAIN_JSON = new Set<SourceTypeId>(['logs', 'tests', 'text']);

/** Types where a very long unbroken line is junk. In HTML and JSON it can be the content. */
const MAY_HAVE_BLOBS = new Set<SourceTypeId>([
  'logs',
  'tests',
  'text',
  'markdown',
  'code',
  'diff',
  'search',
  'config',
  'table',
]);

interface Run {
  text: string;
  removed: Map<string, number>;
  messages: string[];
  unchanged: boolean;
}

/** The outputs that work for this text. The first one is the default. */
export function availableOutputs(type: SourceType, text: string): OutputDefinition[] {
  return type.outputs.filter((output) => output.availableFor?.(text) ?? true);
}

export function resolveOutput(
  type: SourceType,
  text: string,
  wanted: OutputId | undefined,
): OutputDefinition {
  const available = availableOutputs(type, text);
  return available.find((output) => output.id === wanted) ?? available[0] ?? type.outputs[0]!;
}

function cleanerOptions(type: SourceType, request: CleanRequest): CleanerOptions {
  const setting = (id: SourceType['settings'][number]['id']) => {
    const definition = type.settings.find((s) => s.id === id);
    return definition && (request.settings[id] ?? definition.defaultValue);
  };
  const level = LEVELS[request.level];
  return {
    compact: request.compact,
    keepInfo: setting('keepInfo') === true,
    sample: Number(setting('examples') ?? 1) || 1,
    jsonArrays: 'sample',
    maxLen: type.textLimit?.[request.level] ?? level.maxLen,
    keepClass: setting('keepClasses') === true,
    mainOnly: setting('mainOnly') === true,
    pins: request.keepTerms.map((term) => term.trim().toLowerCase()).filter(Boolean),
    bias: level.bias,
    smartRename: setting('smartRename') === true,
    keepFrontmatter: setting('keepFrontmatter') === true,
    keepLinks: setting('keepLinks') === true,
  };
}

async function runOutput(
  type: SourceType,
  output: OutputDefinition,
  text: string,
  options: CleanerOptions,
): Promise<Run> {
  const attempt = async (compact: boolean): Promise<Run> => {
    const removed = new Map<string, number>();
    const messages: string[] = [];
    const report = (what: string, count: number) =>
      void removed.set(what, (removed.get(what) ?? 0) + count);
    let input = text;
    const mayCut = !output.conversion && !isLight(options.bias);
    if (mayCut && MAY_HAVE_BLOBS.has(type.id) && hasDenseLines(input)) {
      input = elideDenseLines(input, options.pins);
      if (input !== text) report('machine-generated block', 1);
    }
    const runOptions = { ...options, compact, report };
    if (MAY_CONTAIN_JSON.has(type.id)) input = compressEmbeddedJson(input, runOptions);
    const result = await output.run(input, runOptions, messages);
    return { text: result, removed, messages, unchanged: result === text };
  };

  const first = await attempt(options.compact);
  if (output.conversion || output.mayGrow) return first;
  if (first.text.trim() && first.text.length < text.length) return first;
  // Indentation alone can make a short result longer than its source.
  if (!options.compact) {
    const compact = await attempt(true);
    if (compact.text.trim() && compact.text.length < text.length) return compact;
  }
  return { text, removed: new Map(), messages: first.messages, unchanged: true };
}

async function runMixed(
  sections: NonNullable<ReturnType<typeof splitMixed>>,
  request: CleanRequest,
  strength: number,
): Promise<Run> {
  const removed = new Map<string, number>();
  const messages: string[] = [];
  const parts: string[] = [];
  let unchanged = true;
  for (const section of sections) {
    const type = sourceType(section.source);
    const options = cleanerOptions(type, { ...request, settings: {} });
    options.bias *= strength;
    let cleaned = section.text;
    try {
      const run = await runOutput(
        type,
        resolveOutput(type, section.text, undefined),
        section.text,
        options,
      );
      cleaned = run.text;
      unchanged &&= run.unchanged;
      run.removed.forEach((count, what) => removed.set(what, (removed.get(what) ?? 0) + count));
      messages.push(...run.messages);
    } catch {
      messages.push('One ' + type.label + ' part could not be cleaned and was kept as it was.');
    }
    parts.push(
      section.kind === 'fence' ? '```' + (section.lang ?? '') + '\n' + cleaned + '\n```' : cleaned,
    );
  }
  return { text: parts.join('\n\n'), removed, messages, unchanged };
}

const withoutSpace = (text: string) => text.replace(/\s+/g, '');

const toRemovals = (removed: Map<string, number>): Removal[] =>
  [...removed].map(([what, count]) => ({ what, count }));

/**
 * Clean one text. Never throws: a failure is a result with a reason.
 */
export async function clean(request: CleanRequest): Promise<CleanResult> {
  if (!request.text.trim()) return { status: 'empty' };
  const secrets = request.hideSecrets ? redactSecrets(request.text) : null;
  const text = secrets?.text ?? request.text;

  const detection: Detection = detect(text);
  const source = request.source === 'auto' ? detection.source : request.source;
  let output: OutputDefinition | null = null;
  let run: (strength: number) => Promise<Run>;

  if (source === 'mixed') {
    const sections = splitMixed(text, detectSingle(text)) ?? [];
    run = (strength) => runMixed(sections, request, strength);
  } else {
    const type = sourceType(source);
    if (request.source !== 'auto' && type.canRead && !type.canRead(text))
      return { status: 'wrong-type', source, detection };
    const chosen = resolveOutput(type, text, request.output);
    output = chosen;
    const options = cleanerOptions(type, request);
    run = (strength) =>
      runOutput(type, chosen, text, { ...options, bias: options.bias * strength });
  }

  try {
    let result = await run(1);
    let cutToFit = false;
    if (
      request.tokenLimit &&
      !output?.conversion &&
      estimateTokens(result.text) > request.tokenLimit
    ) {
      const fit = await fitToBudget(
        async (strength) => {
          result = await run(strength);
          return result.text;
        },
        request.tokenLimit,
        request.keepTerms.map((term) => term.trim().toLowerCase()).filter(Boolean),
      );
      result = { ...result, text: fit.output, unchanged: false };
      cutToFit = fit.truncated;
    }
    const manualMismatch =
      request.source !== 'auto' &&
      source !== 'text' &&
      detection.source !== 'mixed' &&
      detection.source !== source &&
      detection.confidence >= SURE;
    const onlySpace = withoutSpace(result.text) === withoutSpace(text);
    if (onlySpace && manualMismatch && source !== 'mixed')
      return { status: 'wrong-type', source, detection };
    return {
      status: 'done',
      text: result.text,
      detection,
      source,
      output: output?.id ?? null,
      removed: toRemovals(result.removed),
      secretsHidden: secrets?.count ?? 0,
      unchanged: result.unchanged,
      cutToFit,
      messages: result.messages,
    };
  } catch (error) {
    const reason =
      error instanceof ConversionError
        ? error.message
        : 'The text could not be read' +
          (error instanceof Error && error.message ? ': ' + error.message.split('\n')[0] : '.');
    return { status: 'failed', source, reason, detection };
  }
}
