import { SOURCE_TYPES, type Level, type RememberedPreferences } from './engine';

/** Output and level per source type. The pasted text and the type choice are never stored. */
const KEY = 'fluff-preferences';
const LEVELS: readonly Level[] = ['light', 'normal', 'hard'];

/** Reads what an earlier version may have written, so every value is checked. */
export function loadPreferences(): RememberedPreferences {
  const preferences: RememberedPreferences = {};
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<
      string,
      { output?: unknown; level?: unknown } | undefined
    >;
    for (const type of SOURCE_TYPES) {
      const { output, level } = stored[type.id] ?? {};
      const knownOutput = type.outputs.find((definition) => definition.id === output)?.id;
      const knownLevel = LEVELS.find((id) => id === level);
      if (!knownOutput && !knownLevel) continue;
      preferences[type.id] = {
        ...(knownOutput ? { output: knownOutput } : {}),
        ...(knownLevel ? { level: knownLevel } : {}),
      };
    }
  } catch {
    /* storage blocked or damaged: start with the defaults */
  }
  return preferences;
}

export function savePreferences(preferences: RememberedPreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
}
