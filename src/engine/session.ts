import { availableOutputs, resolveOutput } from './clean';
import type {
  CleanRequest,
  Detection,
  Level,
  OutputId,
  SettingId,
  SourceSettings,
  SourceTypeId,
} from './contract';
import { SAMPLE_PAGE } from './sample';
import { SOURCE_TYPES, sourceType } from './sources/registry';
import type { SettingDefinition } from './sources/source-type';

/**
 * The UI rules as pure functions: what is visible, what resets and what is remembered.
 * Both apps render from `controlsFor` and change state only through the functions below.
 */

export interface TypePreferences {
  output?: OutputId;
  level?: Level;
}

export type RememberedPreferences = Partial<Record<SourceTypeId, TypePreferences>>;

export interface Session {
  readonly text: string;
  readonly typeChoice: SourceTypeId | 'auto';
  /** Remembered between visits. The type itself never is. */
  readonly preferences: RememberedPreferences;
  /** The level used for a mixed paste, which has no type of its own. */
  readonly mixedLevel: Level;
  readonly settings: Readonly<Partial<Record<SourceTypeId, SourceSettings>>>;
  readonly keepTerms: readonly string[];
  readonly hideSecrets: boolean;
  readonly tokenLimit: number | null;
  readonly compact: boolean;
  /** How the demo page is shown. Goes away with that text and is never remembered. */
  readonly sampleChoice?: TypePreferences;
}

type ActiveType = Detection['source'];

const DEFAULT_LEVEL: Level = 'normal';
/** Below this share of common text, a change counts as a new paste. */
const SAME_TEXT_SHARE = 0.2;

export const LEVELS: { id: Level; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'normal', label: 'Normal' },
  { id: 'hard', label: 'Hard' },
];

interface StoredPreference {
  output?: unknown;
  level?: unknown;
}

/** Reads stored preferences. An earlier version may have written them, so every value is checked. */
export function parsePreferences(json: string | null): RememberedPreferences {
  let stored: Partial<Record<string, StoredPreference>> | null = null;
  try {
    stored = JSON.parse(json ?? '{}') as typeof stored;
  } catch {
    /* damaged: start with the defaults */
  }
  const preferences: RememberedPreferences = {};
  for (const type of SOURCE_TYPES) {
    const { output, level }: StoredPreference = stored?.[type.id] ?? {};
    const knownOutput = type.outputs.find((definition) => definition.id === output)?.id;
    const knownLevel = LEVELS.find(({ id }) => id === level)?.id;
    if (!knownOutput && !knownLevel) continue;
    preferences[type.id] = {
      ...(knownOutput ? { output: knownOutput } : {}),
      ...(knownLevel ? { level: knownLevel } : {}),
    };
  }
  return preferences;
}

export function createSession(preferences: RememberedPreferences = {}): Session {
  return {
    text: '',
    typeChoice: 'auto',
    preferences,
    mixedLevel: DEFAULT_LEVEL,
    settings: {},
    keepTerms: [],
    hideSecrets: true,
    tokenLimit: null,
    compact: false,
  };
}

/** True when `next` is a different text and not an edit of `previous`. */
export function isNewPaste(previous: string, next: string): boolean {
  if (!previous.trim() || !next.trim()) return false;
  const shorter = Math.min(previous.length, next.length);
  let start = 0;
  while (start < shorter && previous[start] === next[start]) start++;
  let end = 0;
  while (
    end < shorter - start &&
    previous[previous.length - 1 - end] === next[next.length - 1 - end]
  )
    end++;
  return (start + end) / shorter < SAME_TEXT_SHARE;
}

/** Clearing or replacing the text returns to Auto. A type picked before the first paste is kept. */
export function changeText(session: Session, text: string): Session {
  const cleared = session.text.trim() !== '' && text.trim() === '';
  const reset = cleared || isNewPaste(session.text, text);
  if (!reset) return { ...session, text };
  const { sampleChoice: _, ...rest } = session;
  return { ...rest, text, typeChoice: 'auto' };
}

/** Shows the demo page as Markdown at Normal, without touching what is remembered for HTML. */
export const loadSample = (session: Session): Session => ({
  ...session,
  text: SAMPLE_PAGE,
  typeChoice: 'auto',
  sampleChoice: { output: 'markdown', level: 'normal' },
});

const preferencesFor = (session: Session, type: SourceTypeId): TypePreferences => ({
  ...session.preferences[type],
  ...session.sampleChoice,
});

export const chooseType = (session: Session, typeChoice: Session['typeChoice']): Session => ({
  ...session,
  typeChoice,
});

function setPreference(session: Session, type: SourceTypeId, change: TypePreferences): Session {
  const preferences = {
    ...session.preferences,
    [type]: { ...session.preferences[type], ...change },
  };
  // An explicit choice replaces the demo's.
  const sampleChoice = session.sampleChoice && { ...session.sampleChoice, ...change };
  return { ...session, preferences, ...(sampleChoice ? { sampleChoice } : {}) };
}

export const chooseOutput = (session: Session, type: SourceTypeId, output: OutputId): Session =>
  setPreference(session, type, { output });

export const chooseLevel = (session: Session, type: ActiveType, level: Level): Session =>
  type === 'mixed' ? { ...session, mixedLevel: level } : setPreference(session, type, { level });

export const changeSetting = (
  session: Session,
  type: SourceTypeId,
  id: SettingId,
  value: boolean | number,
): Session => ({
  ...session,
  settings: { ...session.settings, [type]: { ...session.settings[type], [id]: value } },
});

export const changeGeneral = (
  session: Session,
  change: Partial<Pick<Session, 'keepTerms' | 'hideSecrets' | 'tokenLimit' | 'compact'>>,
): Session => ({ ...session, ...change });

/** Back to the defaults for the settings that Fine-tune shows now. Other types keep theirs. */
export function resetFineTune(session: Session, type: ActiveType): Session {
  const { keepTerms, hideSecrets, tokenLimit, compact } = createSession();
  const settings = type === 'mixed' ? session.settings : { ...session.settings, [type]: {} };
  return { ...session, settings, keepTerms, hideSecrets, tokenLimit, compact };
}

export const activeType = (session: Session, detection: Detection): ActiveType =>
  session.typeChoice === 'auto' ? detection.source : session.typeChoice;

export interface Controls {
  type: ActiveType;
  /** Empty when there is nothing to choose between. */
  outputs: { id: OutputId; label: string }[];
  output: OutputId | null;
  /** Null when the output is a conversion, which has no levels. */
  level: { value: Level; hint: string } | null;
  settings: (SettingDefinition & { value: boolean | number })[];
  showTokenLimit: boolean;
  /** False when the output has another format than the source, so comparing them says nothing. */
  canCompare: boolean;
  /** True when producing the output downloads code. */
  needsNetwork: boolean;
  /** Number of fine-tune settings that differ from their default. */
  changedCount: number;
}

const MIXED_HINT = 'Each part is cleaned as its own type.';

export function controlsFor(session: Session, detection: Detection): Controls {
  const type = activeType(session, detection);
  const generalChanges = [
    session.keepTerms.length > 0,
    !session.hideSecrets,
    session.tokenLimit !== null,
    session.compact,
  ];
  const count = (changes: boolean[]) => changes.filter(Boolean).length;

  if (type === 'mixed') {
    return {
      type,
      outputs: [],
      output: null,
      level: { value: session.mixedLevel, hint: MIXED_HINT },
      settings: [],
      showTokenLimit: true,
      canCompare: true,
      needsNetwork: false,
      changedCount: count(generalChanges),
    };
  }

  const definition = sourceType(type);
  const preferences = preferencesFor(session, type);
  const output = resolveOutput(definition, session.text, preferences.output);
  const outputs = availableOutputs(definition, session.text);
  const level = preferences.level ?? DEFAULT_LEVEL;
  const settings = definition.settings
    .filter((setting) => setting.outputs?.includes(output.id) ?? true)
    .map((setting) => ({
      ...setting,
      value: session.settings[type]?.[setting.id] ?? setting.defaultValue,
    }));
  if (output.conversion) generalChanges[2] = false;

  return {
    type,
    outputs: outputs.length > 1 ? outputs.map(({ id, label }) => ({ id, label })) : [],
    output: output.id,
    level: output.conversion
      ? null
      : { value: level, hint: (output.levelHints ?? definition.levelHints)[level] },
    settings,
    showTokenLimit: !output.conversion,
    canCompare: output.id === definition.outputs[0]?.id,
    needsNetwork:
      output.needsNetwork?.(session.text, {
        smartRename: session.settings[type]?.smartRename === true,
      }) ?? false,
    changedCount: count([
      ...generalChanges,
      ...settings.map((setting) => setting.value !== setting.defaultValue),
    ]),
  };
}

export function toRequest(session: Session, detection: Detection): CleanRequest {
  const type = activeType(session, detection);
  const preferences = type === 'mixed' ? undefined : preferencesFor(session, type);
  return {
    text: session.text,
    source: session.typeChoice,
    ...(preferences?.output ? { output: preferences.output } : {}),
    level: type === 'mixed' ? session.mixedLevel : (preferences?.level ?? DEFAULT_LEVEL),
    settings: type === 'mixed' ? {} : (session.settings[type] ?? {}),
    keepTerms: [...session.keepTerms],
    hideSecrets: session.hideSecrets,
    tokenLimit: session.tokenLimit,
    compact: session.compact,
  };
}
