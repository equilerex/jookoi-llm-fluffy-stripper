import type { Level, OutputId, SettingId, SourceTypeId } from '../contract';
import { splitLines } from '../core/util';
import type { Options } from '../core/types';

/** The text prepared once, so eleven detectors do not each split it again. */
export interface Sample {
  text: string;
  trimmed: string;
  /** Non-empty lines among the first 500. */
  lines: string[];
}

const SAMPLE_LINES = 500;

export function createSample(text: string): Sample {
  const trimmed = text.trim();
  return {
    text,
    trimmed,
    lines: splitLines(trimmed)
      .slice(0, SAMPLE_LINES)
      .filter((line) => line.trim()),
  };
}

/** Share of the sampled lines that match, 0 to 1. */
export function shareOf(sample: Sample, matches: (line: string) => boolean): number {
  return sample.lines.length ? sample.lines.filter(matches).length / sample.lines.length : 0;
}

export interface CleanerOptions extends Options {
  smartRename: boolean;
  keepFrontmatter: boolean;
  keepLinks: boolean;
}

export interface OutputDefinition {
  id: OutputId;
  label: string;
  /** Turns the text into something else. Level and token limit do not apply. */
  conversion?: boolean;
  /** The result may be longer than the source, for example a report that reorders errors. */
  mayGrow?: boolean;
  /** Replaces the hints of the type where this output behaves differently. */
  levelHints?: Record<Level, string>;
  /** Only offered when this returns true. */
  availableFor?(text: string): boolean;
  /** True when producing it downloads code. The pasted text is never sent. */
  needsNetwork?(text: string, settings: { smartRename: boolean }): boolean;
  /** Throws a ConversionError when the text cannot be converted. */
  run(text: string, options: CleanerOptions, messages: string[]): string | Promise<string>;
}

export interface SettingDefinition {
  id: SettingId;
  label: string;
  /** Toggles start off or on, numbers start at this value. */
  defaultValue: boolean | number;
  min?: number;
  max?: number;
  /** Outputs it applies to. Missing: all outputs of the type. */
  outputs?: OutputId[];
}

export interface SourceType {
  id: SourceTypeId;
  label: string;
  /** How sure we are that the text is this type, 0 to 1. */
  detect(sample: Sample): number;
  /** False when a manual choice of this type cannot work. Missing: any text can be read. */
  canRead?(text: string): boolean;
  /** The first available one is the default. */
  outputs: OutputDefinition[];
  settings: SettingDefinition[];
  levelHints: Record<Level, string>;
  /** Longest text value before it is cut, where it differs from the shared level limits. */
  textLimit?: Partial<Record<Level, number>>;
}

/** A failure with a message that can be shown to the user. */
export class ConversionError extends Error {}
