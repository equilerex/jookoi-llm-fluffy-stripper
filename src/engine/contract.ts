/** Public types of the engine. Both UIs talk to it through these and nothing else. */

export type SourceTypeId =
  | 'html'
  | 'markdown'
  | 'logs'
  | 'tests'
  | 'json'
  | 'code'
  | 'diff'
  | 'search'
  | 'config'
  | 'table'
  | 'text';

export type OutputId =
  | 'html'
  | 'markdown'
  | 'text'
  | 'log'
  | 'root-cause'
  | 'failures'
  | 'json'
  | 'table'
  | 'interfaces'
  | 'outline'
  | 'formatted'
  | 'diff'
  | 'matches'
  | 'config';

export type Level = 'light' | 'normal' | 'hard';
export type SettingId =
  | 'mainOnly'
  | 'keepClasses'
  | 'keepFrontmatter'
  | 'keepLinks'
  | 'keepInfo'
  | 'examples'
  | 'smartRename';
export type SourceSettings = Partial<Record<SettingId, boolean | number>>;

export interface CleanRequest {
  text: string;
  source: SourceTypeId | 'auto';
  /** Missing, or not offered by the source type: the type's default output. */
  output?: OutputId;
  level: Level;
  /** Settings the source type does not declare are ignored. */
  settings: SourceSettings;
  /** Text containing one of these is always kept. */
  keepTerms: string[];
  hideSecrets: boolean;
  tokenLimit: number | null;
  /** Remove line breaks and indentation where the format allows it. */
  compact: boolean;
}

export interface Detection {
  source: SourceTypeId | 'mixed';
  /** 0 to 1. */
  confidence: number;
  /** Set when a second type scored almost as high. */
  runnerUp?: SourceTypeId;
  /** The types found in a mixed paste. */
  parts?: SourceTypeId[];
}

export interface Removal {
  what: string;
  count: number;
}

export type CleanResult =
  | {
      status: 'done';
      text: string;
      detection: Detection;
      source: SourceTypeId | 'mixed';
      /** Null for a mixed paste, where each part uses its own default. */
      output: OutputId | null;
      removed: Removal[];
      secretsHidden: number;
      /** True when there was nothing to remove at this level. */
      unchanged: boolean;
      /** True when the end was cut off to reach the token limit. */
      cutToFit: boolean;
      /** What a conversion did, or could not do. */
      messages: string[];
    }
  | { status: 'empty' }
  | { status: 'wrong-type'; source: SourceTypeId; detection: Detection }
  | { status: 'failed'; source: SourceTypeId | 'mixed'; reason: string; detection: Detection };
